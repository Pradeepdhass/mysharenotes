import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

import { chunkArray, runWithConcurrency } from '../packages/shared/src/services/concurrency.js';
import {
  deduplicateUploadFiles,
  deriveTitleFromFilename,
  findDuplicateNotesInFolder,
  normalizeSharedEmails,
} from '../packages/shared/src/services/noteService.js';
import {
  getDiagnosticsReport,
  logEvent,
  registerListener,
  resetTelemetry,
  sampleMemory,
  sanitizeMeta,
  trackBlobUrl,
  trackOperation,
} from '../packages/shared/src/services/telemetry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

function mb(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function walkFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, acc);
    } else {
      acc.push(full);
    }
  }
  return acc;
}

// 1. DB CONNECTION, INDEXES & CONFIG AUDIT
function checkDatabaseAndConfig() {
  const envPath = path.join(ROOT, '.env');
  const indexesPath = path.join(ROOT, 'firebase/firestore.indexes.json');
  const rulesPath = path.join(ROOT, 'firebase/firestore.rules');
  const configPath = path.join(ROOT, 'packages/shared/src/firebase/config.js');

  const envVars = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/);
      if (match) envVars[match[1]] = match[2];
    }
  }

  const requiredEnv = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_APP_ID',
  ];
  const missingEnv = requiredEnv.filter(
    (k) => !envVars[k] || envVars[k].startsWith('your_')
  );

  const indexesJson = JSON.parse(fs.readFileSync(indexesPath, 'utf8'));
  const indexSignatures = (indexesJson.indexes || []).map((idx) =>
    `${idx.collectionGroup}:${idx.fields.map((f) => `${f.fieldPath}(${f.order || f.arrayConfig})`).join(',')}`
  );

  const requiredIndexes = [
    'notes:uid(ASCENDING),updatedAt(DESCENDING)',
    'notes:sharedWith(CONTAINS),updatedAt(DESCENDING)',
    'notes:uid(ASCENDING),folderId(ASCENDING)',
    'folders:uid(ASCENDING),name(ASCENDING)',
    'folders:sharedWith(CONTAINS),name(ASCENDING)',
  ];
  const missingIndexes = requiredIndexes.filter((sig) => !indexSignatures.includes(sig));

  const configSource = fs.readFileSync(configPath, 'utf8');
  const usesPersistentMultiTab =
    configSource.includes('persistentLocalCache') &&
    configSource.includes('persistentMultipleTabManager');
  const hasUnusedRtdb = configSource.includes('firebase/database');
  const rulesSource = fs.readFileSync(rulesPath, 'utf8');
  const rulesCollections = ['users', 'userDirectory', 'notes', 'noteAttachments', 'folders'].filter(
    (col) => rulesSource.includes(`match /${col}/`)
  );

  return {
    passed: missingEnv.length === 0 && missingIndexes.length === 0 && usesPersistentMultiTab && !hasUnusedRtdb,
    projectId: envVars.VITE_FIREBASE_PROJECT_ID || null,
    missingEnv,
    indexesConfigured: indexSignatures.length,
    missingIndexes,
    persistentMultiTabCache: usesPersistentMultiTab,
    unusedRtdbRemoved: !hasUnusedRtdb,
    rulesCollectionsCovered: rulesCollections.length,
  };
}

// 2. STATIC HTTP LOAD TEST AGAINST BUILT DIST/
async function runHttpLoadTest({ concurrency = 40, totalRequests = 400 } = {}) {
  const distDir = path.join(ROOT, 'apps/web/dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist/index.html missing. Run "npm run build" before system-check.');
  }

  const assetsDir = path.join(distDir, 'assets');
  const assetFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).map((f) => `/assets/${f}`)
    : [];
  const routes = ['/', '/login', ...assetFiles.slice(0, 3)];

  const mimeMap = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const targetFile =
      reqPath === '/' || reqPath === '/login' || reqPath === '/register'
        ? path.join(distDir, 'index.html')
        : path.join(distDir, reqPath.replace(/^\/+/, ''));

    if (!targetFile.startsWith(distDir) || !fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const ext = path.extname(targetFile);
    res.writeHead(200, { 'Content-Type': mimeMap[ext] || 'application/octet-stream' });
    fs.createReadStream(targetFile).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const latencies = [];
  let okCount = 0;
  let errorCount = 0;
  let sampleError = null;

  const startWall = performance.now();
  const requests = Array.from({ length: totalRequests }, (_, i) => routes[i % routes.length]);

  const requestOnce = (route) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: route,
          method: 'GET',
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode || 0));
        }
      );
      req.on('error', reject);
      req.end();
    });

  await runWithConcurrency(requests, concurrency, async (route) => {
    const t0 = performance.now();
    try {
      const status = await requestOnce(route);
      const dt = performance.now() - t0;
      latencies.push(dt);
      if (status >= 200 && status < 400) {
        okCount += 1;
      } else {
        errorCount += 1;
        sampleError = sampleError || `HTTP ${status}`;
      }
    } catch (err) {
      errorCount += 1;
      sampleError = sampleError || err?.message || String(err);
    }
  });

  const elapsedMs = performance.now() - startWall;
  await new Promise((resolve) => server.close(resolve));

  const sorted = [...latencies].sort((a, b) => a - b);
  return {
    passed: errorCount === 0,
    totalRequests,
    concurrency,
    okCount,
    errorCount,
    ...(sampleError ? { sampleError } : {}),
    durationMs: Number(elapsedMs.toFixed(2)),
    throughputReqPerSec: Number(((totalRequests / elapsedMs) * 1000).toFixed(1)),
    latencyMs: {
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      max: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
    },
  };
}

// 3. SERVICE SCALING, CONCURRENCY, MEMORY & CPU MONITORING
async function runServiceStressAndResourceCheck() {
  resetTelemetry();
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();

  const memStart = sampleMemory();
  const cpuStart = process.cpuUsage();
  const wallStart = performance.now();

  // Simulate 5,000 existing notes across folders
  const syntheticNotes = Array.from({ length: 5000 }, (_, i) => ({
    id: `note-${i}`,
    title: `Lecture ${i % 2500}`,
    attachmentName: `lecture-${i % 2500}.pdf`,
    folderId: `folder-${i % 10}`,
    isShared: false,
    sharedWith: i % 5 === 0 ? ['friend@example.com'] : [],
    updatedAt: { toMillis: () => 1700000000000 + i },
  }));

  const syntheticFiles = Array.from({ length: 600 }, (_, i) => ({
    name: `lecture-${i + 2200}.pdf`,
    size: 1024 * 128,
  }));

  // Repeated stress rounds to test memory stability and CPU cost
  let dedupStats = null;
  let duplicateNotesCount = 0;
  for (let round = 0; round < 10; round += 1) {
    dedupStats = await trackOperation('stress.deduplicate5k', async () =>
      deduplicateUploadFiles(syntheticFiles, syntheticNotes, 'folder-0')
    );
    const dups = await trackOperation('stress.findDuplicates5k', async () =>
      findDuplicateNotesInFolder(syntheticNotes, 'folder-0')
    );
    duplicateNotesCount = dups.length;
  }

  // Test bounded concurrency pool + listener & blob lifecycle (verify zero leaks)
  const releaseListeners = [];
  for (let i = 0; i < 20; i += 1) {
    releaseListeners.push(registerListener(`notes:own:user-${i % 5}`));
  }
  const untrackBlobs = Array.from({ length: 50 }, (_, i) => trackBlobUrl(`blob:test-${i}`));

  const batchChunks = chunkArray(
    Array.from({ length: 1200 }, (_, i) => i),
    450
  );

  const concurrencyResults = await trackOperation('stress.concurrencyPool', async () =>
    runWithConcurrency(
      Array.from({ length: 300 }, (_, i) => i),
      6,
      async (item) => {
        normalizeSharedEmails([`USER${item}@Example.com`, `user${item}@example.com`]);
        return deriveTitleFromFilename(`Chapter_${item}.pdf`);
      }
    )
  );

  // Trigger >500ms synthetic slow operation to verify slow-API alerting works
  await trackOperation(
    'stress.slowProbe',
    () => new Promise((r) => setTimeout(r, 30)),
    { slowThresholdMs: 10, category: 'db' }
  );

  for (const rel of releaseListeners) rel();
  for (const untrack of untrackBlobs) untrack();

  // Stress ring-buffer bounds (1,000 logs -> must stay capped at MAX_LOGS=200)
  for (let i = 0; i < 1000; i += 1) {
    logEvent('info', 'load-check', `Synthetic log #${i}`, {
      apiKey: 'secret-value-should-redact',
      token: 'jwt-should-redact',
    });
  }

  const wallElapsedMs = performance.now() - wallStart;
  const cpuDelta = process.cpuUsage(cpuStart);
  loopDelay.disable();

  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
  }
  const memEnd = sampleMemory();
  const report = getDiagnosticsReport();

  const cpuUserMs = cpuDelta.user / 1000;
  const cpuSystemMs = cpuDelta.system / 1000;
  const cpuTotalMs = cpuUserMs + cpuSystemMs;
  const cpuUtilizationPct = Number(((cpuTotalMs / wallElapsedMs) * 100).toFixed(1));

  return {
    scaling: {
      syntheticNotesScanned: syntheticNotes.length,
      dedupUnique: dedupStats.uniqueFiles.length,
      dedupSkipped: dedupStats.skippedDuplicates,
      duplicatesDetected: duplicateNotesCount,
      batchChunksFor1200Writes: batchChunks.map((c) => c.length),
      concurrencySucceeded: concurrencyResults.filter((r) => r.status === 'fulfilled').length,
    },
    memory: {
      startHeapUsedMB: mb(memStart.heapUsedBytes),
      endHeapUsedMB: mb(memEnd.heapUsedBytes),
      heapDeltaMB: mb(memEnd.heapUsedBytes - memStart.heapUsedBytes),
      rssMB: mb(memEnd.rssBytes),
      activeListenersAfterCleanup: memEnd.activeListeners,
      activeBlobUrlsAfterCleanup: memEnd.activeBlobUrls,
      bufferedLogsCappedAt: memEnd.bufferedLogs,
      passed:
        memEnd.activeListeners === 0 &&
        memEnd.activeBlobUrls === 0 &&
        memEnd.bufferedLogs <= 200,
    },
    cpu: {
      cores: os.cpus().length,
      wallElapsedMs: Number(wallElapsedMs.toFixed(2)),
      cpuUserMs: Number(cpuUserMs.toFixed(2)),
      cpuSystemMs: Number(cpuSystemMs.toFixed(2)),
      cpuUtilizationPct,
      eventLoopDelayMs: {
        p50: Number((loopDelay.percentile(50) / 1e6).toFixed(2)),
        p95: Number((loopDelay.percentile(95) / 1e6).toFixed(2)),
        max: Number((loopDelay.max / 1e6).toFixed(2)),
      },
    },
    telemetryReport: report,
  };
}

// 4. LOG & SOURCE HYGIENE CHECK
function checkSourceLogsAndSecrets() {
  const srcFiles = [
    ...walkFiles(path.join(ROOT, 'apps/web/src')),
    ...walkFiles(path.join(ROOT, 'packages/shared/src')),
  ].filter((f) => /\.(js|jsx)$/.test(f));
  const consoleLeaks = [];
  const dangerousCalls = [];

  for (const file of srcFiles) {
    const rel = path.relative(ROOT, file);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/\bconsole\.(log|debug|info|warn|error)\s*\(/.test(line)) {
        consoleLeaks.push(`${rel}:${idx + 1}`);
      }
      if (/\beval\s*\(|new Function\s*\(/.test(line)) {
        dangerousCalls.push(`${rel}:${idx + 1}`);
      }
    });
  }

  const sanitizedSample = sanitizeMeta({
    password: 'abc',
    apiKey: 'xyz',
    noteId: 'n1',
  });
  const redactionWorks =
    sanitizedSample.password === '[REDACTED]' &&
    sanitizedSample.apiKey === '[REDACTED]' &&
    sanitizedSample.noteId === 'n1';

  return {
    passed: consoleLeaks.length === 0 && dangerousCalls.length === 0 && redactionWorks,
    filesScanned: srcFiles.length,
    consoleLeaks,
    dangerousCalls,
    redactionWorks,
  };
}

async function main() {
  const dbCheck = checkDatabaseAndConfig();
  const httpLoad = await runHttpLoadTest({ concurrency: 40, totalRequests: 400 });
  const stress = await runServiceStressAndResourceCheck();
  const logCheck = checkSourceLogsAndSecrets();

  const summary = {
    dbConnectionAndIndexes: dbCheck,
    loadTestingHttp: httpLoad,
    architectureScaling: stress.scaling,
    memoryCheck: stress.memory,
    cpuMonitoring: stress.cpu,
    logCheck: {
      ...logCheck,
      runtimeErrorLogs: stress.telemetryReport.errorLogs.length,
      slowApiAlertsTriggered: stress.telemetryReport.slowOperations.length,
      operationsSummary: stress.telemetryReport.operations,
    },
  };

  console.log(JSON.stringify(summary, null, 2));

  const allPassed =
    dbCheck.passed && httpLoad.passed && stress.memory.passed && logCheck.passed;
  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
