const MAX_LOGS = 200;
const MAX_ALERT_LOGS = 50;
const MAX_SAMPLES_PER_OP = 100;
const DEFAULT_SLOW_THRESHOLD_MS = 500;

const SENSITIVE_KEY_PATTERN = /(password|token|secret|apikey|api_key|authorization|credential)/i;

const state = {
  logs: [],
  slowLogs: [],
  errorLogs: [],
  operations: new Map(),
  listeners: new Map(),
  activeBlobUrls: new Set(),
  cpu: {
    longTaskCount: 0,
    maxLongTaskMs: 0,
    lagSamples: [],
    maxLagMs: 0,
    monitoring: false,
  },
};

let cpuMonitorStopper = null;

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  if (Array.isArray(meta)) return meta.slice(0, 20).map(sanitizeMeta);

  const cleaned = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      cleaned[key] = '[REDACTED]';
    } else if (value && typeof value === 'object') {
      cleaned[key] = sanitizeMeta(value);
    } else if (typeof value === 'string' && value.length > 300) {
      cleaned[key] = `${value.slice(0, 300)}...`;
    } else {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function logEvent(level, category, message, meta = null) {
  const entry = {
    ts: new Date().toISOString(),
    level: level || 'info',
    category: category || 'app',
    message: String(message || ''),
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };

  state.logs.push(entry);
  if (state.logs.length > MAX_LOGS) {
    state.logs.shift();
  }
  if (entry.category === 'slow-api') {
    state.slowLogs.push(entry);
    if (state.slowLogs.length > MAX_ALERT_LOGS) state.slowLogs.shift();
  }
  if (entry.level === 'error') {
    state.errorLogs.push(entry);
    if (state.errorLogs.length > MAX_ALERT_LOGS) state.errorLogs.shift();
  }
  return entry;
}

function recordOperationMetric(name, durationMs, ok, slowThresholdMs, category, errorMessage) {
  let metric = state.operations.get(name);
  if (!metric) {
    metric = {
      name,
      category,
      count: 0,
      errors: 0,
      slowCount: 0,
      totalMs: 0,
      maxMs: 0,
      lastMs: 0,
      samples: [],
    };
    state.operations.set(name, metric);
  }

  metric.count += 1;
  metric.totalMs += durationMs;
  metric.lastMs = Number(durationMs.toFixed(2));
  if (durationMs > metric.maxMs) {
    metric.maxMs = Number(durationMs.toFixed(2));
  }
  metric.samples.push(durationMs);
  if (metric.samples.length > MAX_SAMPLES_PER_OP) {
    metric.samples.shift();
  }

  if (!ok) {
    metric.errors += 1;
    logEvent('error', category, `${name} failed (${durationMs.toFixed(1)}ms)`, {
      error: errorMessage,
    });
  } else if (durationMs > slowThresholdMs) {
    metric.slowCount += 1;
    logEvent('warn', 'slow-api', `${name} exceeded ${slowThresholdMs}ms threshold`, {
      durationMs: Number(durationMs.toFixed(2)),
      category,
    });
  }
}

export async function trackOperation(
  name,
  fn,
  { slowThresholdMs = DEFAULT_SLOW_THRESHOLD_MS, category = 'db' } = {}
) {
  const start = nowMs();
  try {
    const result = await fn();
    recordOperationMetric(name, nowMs() - start, true, slowThresholdMs, category);
    return result;
  } catch (err) {
    recordOperationMetric(
      name,
      nowMs() - start,
      false,
      slowThresholdMs,
      category,
      err?.message || String(err)
    );
    throw err;
  }
}

export function registerListener(key, meta = {}) {
  const existing = state.listeners.get(key);
  if (existing) {
    existing.count += 1;
    existing.lastUpdated = Date.now();
  } else {
    state.listeners.set(key, {
      key,
      count: 1,
      createdAt: Date.now(),
      lastUpdated: Date.now(),
      ...meta,
    });
  }
  logEvent('info', 'db-pool', `Listener attached: ${key}`, {
    activeCount: state.listeners.get(key).count,
  });

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const entry = state.listeners.get(key);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      state.listeners.delete(key);
    }
    logEvent('info', 'db-pool', `Listener released: ${key}`);
  };
}

export function trackBlobUrl(url) {
  if (!url) return () => {};
  state.activeBlobUrls.add(url);
  return () => {
    state.activeBlobUrls.delete(url);
  };
}

export function sampleMemory() {
  if (typeof process !== 'undefined' && typeof process.memoryUsage === 'function') {
    const mem = process.memoryUsage();
    return {
      environment: 'node',
      rssBytes: mem.rss,
      heapTotalBytes: mem.heapTotal,
      heapUsedBytes: mem.heapUsed,
      externalBytes: mem.external,
      activeListeners: state.listeners.size,
      activeBlobUrls: state.activeBlobUrls.size,
      bufferedLogs: state.logs.length,
    };
  }

  const perfMem =
    typeof performance !== 'undefined' && performance.memory ? performance.memory : null;
  return {
    environment: 'browser',
    heapUsedBytes: perfMem ? perfMem.usedJSHeapSize : null,
    heapTotalBytes: perfMem ? perfMem.totalJSHeapSize : null,
    heapLimitBytes: perfMem ? perfMem.jsHeapSizeLimit : null,
    activeListeners: state.listeners.size,
    activeBlobUrls: state.activeBlobUrls.size,
    bufferedLogs: state.logs.length,
  };
}

export function startCpuMonitor(intervalMs = 2000) {
  if (cpuMonitorStopper) return cpuMonitorStopper;
  state.cpu.monitoring = true;

  let observer = null;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const supported = PerformanceObserver.supportedEntryTypes || [];
      if (supported.includes('longtask')) {
        observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            state.cpu.longTaskCount += 1;
            if (entry.duration > state.cpu.maxLongTaskMs) {
              state.cpu.maxLongTaskMs = Number(entry.duration.toFixed(2));
            }
            if (entry.duration > 100) {
              logEvent('warn', 'cpu', `Main-thread long task detected (${entry.duration.toFixed(1)}ms)`);
            }
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
      }
    } catch {
      observer = null;
    }
  }

  let expected = nowMs() + intervalMs;
  const timer = setInterval(() => {
    const current = nowMs();
    const lag = Math.max(0, current - expected);
    expected = current + intervalMs;

    state.cpu.lagSamples.push(lag);
    if (state.cpu.lagSamples.length > 60) {
      state.cpu.lagSamples.shift();
    }
    if (lag > state.cpu.maxLagMs) {
      state.cpu.maxLagMs = Number(lag.toFixed(2));
    }
  }, intervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  cpuMonitorStopper = () => {
    clearInterval(timer);
    if (observer) {
      observer.disconnect();
    }
    state.cpu.monitoring = false;
    cpuMonitorStopper = null;
  };

  return cpuMonitorStopper;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

export function getDiagnosticsReport(extraConnectionInfo = null) {
  const operations = [];
  for (const metric of state.operations.values()) {
    const sorted = [...metric.samples].sort((a, b) => a - b);
    operations.push({
      name: metric.name,
      category: metric.category,
      count: metric.count,
      errors: metric.errors,
      slowCount: metric.slowCount,
      avgMs: metric.count > 0 ? Number((metric.totalMs / metric.count).toFixed(2)) : 0,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      maxMs: metric.maxMs,
      lastMs: metric.lastMs,
    });
  }

  const lagSamples = state.cpu.lagSamples;
  const avgLagMs =
    lagSamples.length > 0
      ? Number((lagSamples.reduce((a, b) => a + b, 0) / lagSamples.length).toFixed(2))
      : 0;

  return {
    generatedAt: new Date().toISOString(),
    dbConnection: extraConnectionInfo,
    memory: sampleMemory(),
    cpu: {
      monitoring: state.cpu.monitoring,
      longTaskCount: state.cpu.longTaskCount,
      maxLongTaskMs: state.cpu.maxLongTaskMs,
      avgEventLoopLagMs: avgLagMs,
      maxEventLoopLagMs: state.cpu.maxLagMs,
    },
    listeners: Array.from(state.listeners.values()),
    operations: operations.sort((a, b) => b.p95Ms - a.p95Ms),
    slowOperations: [...state.slowLogs],
    errorLogs: [...state.errorLogs],
    recentLogs: state.logs.slice(-30),
  };
}

export function resetTelemetry() {
  state.logs.length = 0;
  state.slowLogs.length = 0;
  state.errorLogs.length = 0;
  state.operations.clear();
  state.listeners.clear();
  state.activeBlobUrls.clear();
  state.cpu.longTaskCount = 0;
  state.cpu.maxLongTaskMs = 0;
  state.cpu.lagSamples.length = 0;
  state.cpu.maxLagMs = 0;
}

if (typeof window !== 'undefined') {
  window.__NOTENEST_DIAGNOSTICS__ = {
    report: () => getDiagnosticsReport(),
    memory: () => sampleMemory(),
    logs: () => [...state.logs],
  };
}
