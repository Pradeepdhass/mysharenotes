import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  ref,
} from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from '../firebase/config.js';
import { chunkArray, runWithConcurrency } from './concurrency.js';
import { logEvent, registerListener, trackBlobUrl, trackOperation } from './telemetry.js';
import {
  downloadAttachmentOnPlatform,
  isNativeMobile,
  openAttachmentOnPlatform,
} from './capacitorConnector.js';

export const NOTE_CATEGORIES = ['Personal', 'Work', 'Study', 'Ideas'];
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGE_INPUT_BYTES = 100 * 1024 * 1024;
export const CHUNK_RAW_BYTES = 600000;
export const MAX_CHUNK_COUNT = 200;
export const MAX_SHARED_MEMBERS = 50;

export function formatFileSize(bytes = 0) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function deriveTitleFromFilename(filename = '') {
  const raw = String(filename || '').trim();
  if (!raw) return 'Untitled Note';
  const withoutExt = raw.replace(/\.[^/.]+$/, '').trim();
  return (withoutExt || raw).slice(0, 200);
}

export function deduplicateUploadFiles(files = [], existingNotes = [], folderId = '') {
  const targetFolderId = (folderId || '').trim();
  const existingNames = new Set();
  const existingTitles = new Set();

  for (const note of existingNotes) {
    if (note.isShared) continue;
    if ((note.folderId || '') !== targetFolderId) continue;
    if (note.attachmentName) {
      existingNames.add(note.attachmentName.trim().toLowerCase());
    }
    if (note.title) {
      existingTitles.add(note.title.trim().toLowerCase());
    }
  }

  const seenBatchNames = new Set();
  const seenBatchTitles = new Set();
  const uniqueFiles = [];
  let skippedDuplicates = 0;

  for (const file of files) {
    const fileKey = (file.name || '').trim().toLowerCase();
    const titleKey = deriveTitleFromFilename(file.name).toLowerCase();

    const isDup =
      existingNames.has(fileKey) ||
      existingTitles.has(titleKey) ||
      seenBatchNames.has(fileKey) ||
      seenBatchTitles.has(titleKey);

    if (isDup) {
      skippedDuplicates += 1;
      continue;
    }

    seenBatchNames.add(fileKey);
    seenBatchTitles.add(titleKey);
    uniqueFiles.push(file);
  }

  return { uniqueFiles, skippedDuplicates };
}

export function findDuplicateNotesInFolder(notes = [], folderId = '') {
  const targetFolderId = (folderId || '').trim();
  const groups = new Map();

  for (const note of notes) {
    if (note.isShared) continue;
    if ((note.folderId || '') !== targetFolderId) continue;

    const key = (note.attachmentName || note.title || '').trim().toLowerCase();
    if (!key) continue;

    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(note);
  }

  const duplicatesToRemove = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;

    const sorted = [...group].sort((a, b) => {
      const aShared = Array.isArray(a.sharedWith) ? a.sharedWith.length : 0;
      const bShared = Array.isArray(b.sharedWith) ? b.sharedWith.length : 0;
      if (aShared !== bShared) return bShared - aShared;

      const aHasFile = Boolean(a.attachmentUrl || a.attachmentId);
      const bHasFile = Boolean(b.attachmentUrl || b.attachmentId);
      if (aHasFile !== bHasFile) return bHasFile ? 1 : -1;

      const aTime =
        typeof a.updatedAt?.toMillis === 'function' ? a.updatedAt.toMillis() : 0;
      const bTime =
        typeof b.updatedAt?.toMillis === 'function' ? b.updatedAt.toMillis() : 0;
      return bTime - aTime;
    });

    duplicatesToRemove.push(...sorted.slice(1));
  }

  return duplicatesToRemove;
}

const NOTES_COLLECTION = 'notes';
const ATTACHMENTS_COLLECTION = 'noteAttachments';
const CHUNK_UPLOAD_CONCURRENCY = 4;
const CHUNK_DOWNLOAD_CONCURRENCY = 6;
const CHUNK_RETRY_COUNT = 2;
const CHUNK_OP_TIMEOUT_MS = 30000;
const MAX_CACHEABLE_BLOB_BYTES = 10 * 1024 * 1024;
const NOTES_QUERY_LIMIT = 500;
const SHARED_NOTES_QUERY_LIMIT = 250;
const BATCH_WRITE_LIMIT = 450;

async function retryAsync(task, retries = CHUNK_RETRY_COUNT, baseDelayMs = 400) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await task();
    } catch (err) {
      lastError = err;
      const code = err?.code || '';
      if (code === 'permission-denied' || code === 'invalid-argument' || code === 'resource-exhausted') {
        throw err;
      }
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

function assertDbReady() {
  if (!isFirebaseConfigured || !db) {
    throw new Error('Firebase is not configured. Check your .env file.');
  }
}

function withTimeout(promise, ms, timeoutMessage) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error(timeoutMessage)), ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

function formatFirebaseSaveError(error, context = 'save') {
  const code = error?.code || '';
  if (code === 'permission-denied' || /insufficient permissions/i.test(error?.message || '')) {
    return 'Firestore permission denied. Publish the latest firestore.rules in Firebase Console → Firestore → Rules.';
  }
  if (code === 'resource-exhausted') {
    return 'Firestore quota or storage limit reached. Upgrade your plan or delete unused attachments.';
  }
  if (code === 'unavailable') {
    return 'Cannot reach Cloud Firestore. Check your internet connection.';
  }
  return error?.message || `Failed to ${context}. Please try again.`;
}

const SAFE_INLINE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const MIME_TO_IMAGE_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
};

const MAX_PREVIEW_CACHE_ENTRIES = 60;
const PREVIEW_CACHE = new Map();
const INFLIGHT_PREVIEW_LOADS = new Map();

function getAttachmentCacheKey(note) {
  if (!note) return '';
  if (note.attachmentId) return `att:${note.attachmentId}`;
  if (note.attachmentUrl) return `url:${note.attachmentUrl}`;
  return '';
}

function evictAttachmentCacheEntry(attachmentId = null, attachmentUrl = null) {
  const keys = [];
  if (attachmentId) keys.push(`att:${attachmentId}`);
  if (attachmentUrl) keys.push(`url:${attachmentUrl}`);
  for (const key of keys) {
    const cached = PREVIEW_CACHE.get(key);
    if (cached) {
      cached.cleanup?.();
      PREVIEW_CACHE.delete(key);
    }
  }
}

export function clearAttachmentPreviewCache() {
  for (const cached of PREVIEW_CACHE.values()) {
    cached.cleanup?.();
  }
  PREVIEW_CACHE.clear();
  INFLIGHT_PREVIEW_LOADS.clear();
}

export function isSafeHttpsUrl(url) {
  return typeof url === 'string' && /^https:\/\//i.test(url.trim());
}

export function isSafeInlinePreview(mimeType = '', filename = '') {
  const normalizedType = String(mimeType || '').toLowerCase();
  const normalizedName = String(filename || '').toLowerCase();
  if (normalizedType === 'application/pdf' || normalizedName.endsWith('.pdf')) {
    return 'pdf';
  }
  if (
    SAFE_INLINE_IMAGE_TYPES.has(normalizedType) ||
    /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(normalizedName)
  ) {
    return 'image';
  }
  return 'download';
}

export function isImageFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  return SAFE_INLINE_IMAGE_TYPES.has(type) || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(name);
}

export function isPdfFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  return type === 'application/pdf' || name.endsWith('.pdf');
}

export function isImageAttachmentName(filename = '') {
  return isSafeInlinePreview('', filename) === 'image';
}

export function isPdfAttachmentName(filename = '') {
  return isSafeInlinePreview('', filename) === 'pdf';
}

function ensureImageFilenameExtension(file) {
  if (!file || typeof File === 'undefined') return file;
  const rawName = (file.name || 'photo').trim();
  if (/\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(rawName)) {
    return file;
  }
  const type = String(file.type || '').toLowerCase();
  const ext = MIME_TO_IMAGE_EXT[type] || '.png';
  const baseName = rawName.replace(/\.[^/.]+$/, '') || 'photo';
  return new File([file], `${baseName}${ext}`, {
    type: file.type || 'image/png',
    lastModified: file.lastModified || Date.now(),
  });
}

export async function prepareAttachmentFile(file) {
  if (!file) return null;
  if (!isImageFile(file)) {
    return file;
  }

  const normalized = ensureImageFilenameExtension(file);
  // Keep smaller images and animated GIFs untouched; compress large photos so previews load quickly.
  const TARGET_COMPRESSED_BYTES = 2.4 * 1024 * 1024;
  if (
    normalized.size <= TARGET_COMPRESSED_BYTES ||
    String(normalized.type || '').toLowerCase() === 'image/gif' ||
    typeof document === 'undefined'
  ) {
    return normalized;
  }

  try {
    const objectUrl = URL.createObjectURL(normalized);
    const img = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Could not decode image'));
      element.src = objectUrl;
    }).finally(() => {
      URL.revokeObjectURL(objectUrl);
    });

    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const targetW = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const targetH = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return normalized;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of [0.85, 0.72, 0.58]) {
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      );
      if (blob && blob.size < normalized.size && blob.size <= MAX_ATTACHMENT_BYTES) {
        const baseName = normalized.name.replace(/\.[^/.]+$/, '') || 'photo';
        return new File([blob], `${baseName}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
      }
    }
    return normalized;
  } catch {
    return normalized;
  }
}

export async function blobToBase64Data(blob) {
  const buffer = await blob.arrayBuffer();
  return uint8ToBase64(new Uint8Array(buffer));
}

function uint8ToBase64(bytes) {
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const chunk = bytes.subarray(i, i + sliceSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64ToBlob(base64, mimeType) {
  return new Blob([base64ToUint8Array(base64)], {
    type: mimeType || 'application/octet-stream',
  });
}

function chunksToBlob(orderedBase64Chunks, mimeType) {
  const type = mimeType || 'application/octet-stream';
  if (orderedBase64Chunks.length === 0) {
    return new Blob([], { type });
  }

  const canDecodeIndividually = orderedBase64Chunks.every(
    (chunk, idx) => idx === orderedBase64Chunks.length - 1 || chunk.length % 4 === 0
  );

  if (canDecodeIndividually) {
    const byteParts = orderedBase64Chunks.map((chunk) =>
      chunk ? base64ToUint8Array(chunk) : new Uint8Array(0)
    );
    return new Blob(byteParts, { type });
  }

  return base64ToBlob(orderedBase64Chunks.join(''), type);
}

export function normalizeSharedEmails(emails = []) {
  if (!Array.isArray(emails)) return [];
  const unique = new Set();
  for (const email of emails) {
    if (typeof email === 'string') {
      const cleaned = email.trim().toLowerCase();
      if (cleaned) unique.add(cleaned);
    }
  }
  return Array.from(unique).slice(0, MAX_SHARED_MEMBERS);
}

async function uploadAttachmentToFirestore(uid, file, sharedWith = [], onProgress = null) {
  assertDbReady();

  const totalBytes = file.size || 0;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_RAW_BYTES));
  if (totalChunks > MAX_CHUNK_COUNT) {
    throw new Error(`Attachment exceeds the maximum chunk limit (${MAX_CHUNK_COUNT} chunks).`);
  }

  const attachmentRef = doc(collection(db, ATTACHMENTS_COLLECTION));
  await withTimeout(
    setDoc(attachmentRef, {
      uid,
      sharedWith: normalizeSharedEmails(sharedWith),
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: totalBytes,
      chunkCount: totalChunks,
      createdAt: serverTimestamp(),
    }),
    15000,
    'Saving attachment metadata timed out. Publish the latest firestore.rules in Firebase Console.'
  );

  const indices = Array.from({ length: totalChunks }, (_, i) => i);
  let completedChunks = 0;
  let uploadedBytes = 0;
  let firstError = null;

  onProgress?.({
    phase: 'upload',
    done: 0,
    total: totalChunks,
    percent: 0,
    bytesDone: 0,
    bytesTotal: totalBytes,
  });

  const results = await runWithConcurrency(indices, CHUNK_UPLOAD_CONCURRENCY, async (index) => {
    if (firstError) return;

    const start = index * CHUNK_RAW_BYTES;
    const end = Math.min(start + CHUNK_RAW_BYTES, totalBytes);
    const slice = end > start ? file.slice(start, end) : null;
    const chunkData = slice ? uint8ToBase64(new Uint8Array(await slice.arrayBuffer())) : '';

    try {
      await retryAsync(() =>
        withTimeout(
          setDoc(doc(db, ATTACHMENTS_COLLECTION, attachmentRef.id, 'chunks', String(index)), {
            uid,
            index,
            data: chunkData,
          }),
          CHUNK_OP_TIMEOUT_MS,
          `Uploading chunk ${index + 1}/${totalChunks} timed out. Check your internet connection.`
        )
      );
    } catch (err) {
      firstError = firstError || err;
      throw err;
    }

    completedChunks += 1;
    uploadedBytes += Math.max(0, end - start);
    onProgress?.({
      phase: 'upload',
      done: completedChunks,
      total: totalChunks,
      percent: Math.round((completedChunks / totalChunks) * 100),
      bytesDone: Math.min(uploadedBytes, totalBytes),
      bytesTotal: totalBytes,
    });
  });

  const failed = results.find((r) => r.status === 'rejected');
  if (failed || firstError) {
    await deleteNoteAttachment(null, attachmentRef.id).catch(() => {});
    throw failed?.reason || firstError;
  }

  return {
    attachmentName: file.name,
    attachmentId: attachmentRef.id,
  };
}

export async function uploadNoteAttachment(uid, file, sharedWith = [], onProgress = null) {
  if (!uid) throw new Error('You must be signed in to upload files.');
  if (!file) return null;

  const preparedFile = await prepareAttachmentFile(file);

  if (preparedFile.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Attachment must be smaller than 100 MB.');
  }

  return trackOperation(
    'attachment.upload',
    async () => {
      try {
        return await uploadAttachmentToFirestore(uid, preparedFile, sharedWith, onProgress);
      } catch (error) {
        throw new Error(formatFirebaseSaveError(error, 'save attachment'));
      }
    },
    { category: 'storage', slowThresholdMs: 5000 }
  );
}

async function fetchFirestoreAttachmentPayload(note, onProgress = null) {
  assertDbReady();
  try {
    const metaSnap = await getDoc(doc(db, ATTACHMENTS_COLLECTION, note.attachmentId));
    if (!metaSnap.exists()) {
      throw new Error('Attachment was not found.');
    }

    const meta = metaSnap.data();
    const expectedCount = Number(meta.chunkCount) || 0;
    let orderedBase64Chunks = [];

    if (expectedCount > 10) {
      const indices = Array.from({ length: expectedCount }, (_, i) => i);
      orderedBase64Chunks = new Array(expectedCount).fill('');
      let completedChunks = 0;
      let firstError = null;

      onProgress?.({
        phase: 'download',
        done: 0,
        total: expectedCount,
        percent: 0,
      });

      const results = await runWithConcurrency(indices, CHUNK_DOWNLOAD_CONCURRENCY, async (index) => {
        if (firstError) return;

        try {
          const chunkSnap = await retryAsync(() =>
            withTimeout(
              getDoc(doc(db, ATTACHMENTS_COLLECTION, note.attachmentId, 'chunks', String(index))),
              CHUNK_OP_TIMEOUT_MS,
              `Loading chunk ${index + 1}/${expectedCount} timed out. Check your internet connection.`
            )
          );
          if (!chunkSnap.exists()) {
            throw new Error(`Attachment chunk ${index + 1}/${expectedCount} is missing.`);
          }
          orderedBase64Chunks[index] = chunkSnap.data()?.data || '';
        } catch (err) {
          firstError = firstError || err;
          throw err;
        }

        completedChunks += 1;
        onProgress?.({
          phase: 'download',
          done: completedChunks,
          total: expectedCount,
          percent: Math.round((completedChunks / expectedCount) * 100),
        });
      });

      const failed = results.find((r) => r.status === 'rejected');
      if (failed || firstError) {
        throw failed?.reason || firstError;
      }
    } else {
      const chunksCollection = collection(db, ATTACHMENTS_COLLECTION, note.attachmentId, 'chunks');
      const chunksQuery = !note.isShared && meta?.uid
        ? query(chunksCollection, where('uid', '==', meta.uid))
        : chunksCollection;
      const chunksSnap = await getDocs(chunksQuery);

      orderedBase64Chunks = chunksSnap.docs
        .map((d) => ({ index: Number(d.id), ...d.data() }))
        .sort((a, b) => a.index - b.index)
        .map((c) => c.data || '');
    }

    const rawMime = meta.mimeType || 'application/octet-stream';
    const fileName = meta.name || note.attachmentName || 'attachment';
    const previewKind = isSafeInlinePreview(rawMime, fileName);

    // Force active HTML/SVG payloads to safe octet-stream so they download instead of executing scripts.
    const safeBlobType =
      previewKind === 'pdf'
        ? 'application/pdf'
        : previewKind === 'image'
          ? rawMime
          : 'application/octet-stream';

    const blob = chunksToBlob(orderedBase64Chunks, safeBlobType);
    return { blob, name: fileName, mimeType: safeBlobType, previewKind, size: blob.size };
  } catch (error) {
    if (error?.message === 'Attachment was not found.') {
      throw error;
    }
    throw new Error(formatFirebaseSaveError(error, 'load attachment'));
  }
}

export async function loadNoteAttachmentBlob(note, onProgress = null) {
  if (!note) return null;

  if (note.attachmentUrl) {
    if (!isSafeHttpsUrl(note.attachmentUrl)) {
      throw new Error('Blocked unsafe attachment URL.');
    }
    const response = await fetch(note.attachmentUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch attachment (${response.status}).`);
    }
    const blob = await response.blob();
    const fileName = note.attachmentName || 'attachment';
    const rawMime = blob.type || '';
    return {
      blob,
      name: fileName,
      mimeType: rawMime,
      previewKind: isSafeInlinePreview(rawMime, fileName),
      size: blob.size,
    };
  }

  if (!note.attachmentId) return null;
  return trackOperation(
    'attachment.loadBlob',
    () => fetchFirestoreAttachmentPayload(note, onProgress),
    { category: 'db', slowThresholdMs: 3000 }
  );
}

export async function loadNoteAttachmentCached(note) {
  const key = getAttachmentCacheKey(note);
  if (!key) return null;

  if (PREVIEW_CACHE.has(key)) {
    const existing = PREVIEW_CACHE.get(key);
    PREVIEW_CACHE.delete(key);
    PREVIEW_CACHE.set(key, existing);
    return existing;
  }

  if (INFLIGHT_PREVIEW_LOADS.has(key)) {
    return INFLIGHT_PREVIEW_LOADS.get(key);
  }

  const loadPromise = (async () => {
    const loaded = await loadNoteAttachment(note);
    if (!loaded) return null;
    const entry = {
      url: loaded.url,
      name: loaded.name,
      mimeType: loaded.mimeType,
      previewKind: loaded.previewKind,
      size: loaded.size || 0,
      cleanup: loaded.revoke,
    };
    if ((loaded.size || 0) <= MAX_CACHEABLE_BLOB_BYTES) {
      if (PREVIEW_CACHE.size >= MAX_PREVIEW_CACHE_ENTRIES) {
        const oldestKey = PREVIEW_CACHE.keys().next().value;
        const oldest = PREVIEW_CACHE.get(oldestKey);
        oldest?.cleanup?.();
        PREVIEW_CACHE.delete(oldestKey);
      }
      PREVIEW_CACHE.set(key, entry);
    }
    return entry;
  })().finally(() => {
    INFLIGHT_PREVIEW_LOADS.delete(key);
  });

  INFLIGHT_PREVIEW_LOADS.set(key, loadPromise);
  return loadPromise;
}

export async function loadNoteAttachment(note, onProgress = null) {
  if (!note) return null;

  if (note.attachmentUrl) {
    if (!isSafeHttpsUrl(note.attachmentUrl)) {
      throw new Error('Blocked unsafe attachment URL.');
    }
    return {
      url: note.attachmentUrl,
      name: note.attachmentName || 'attachment',
      mimeType: '',
      previewKind: isSafeInlinePreview('', note.attachmentName),
      size: 0,
      revoke: () => {},
    };
  }

  if (!note.attachmentId) return null;
  assertDbReady();

  return trackOperation(
    'attachment.load',
    async () => {
      const { blob, name, mimeType, previewKind, size } = await fetchFirestoreAttachmentPayload(
        note,
        onProgress
      );
      const objectUrl = URL.createObjectURL(blob);
      const untrackBlob = trackBlobUrl(objectUrl);

      return {
        url: objectUrl,
        name,
        mimeType,
        previewKind,
        size,
        revoke: () => {
          untrackBlob();
          URL.revokeObjectURL(objectUrl);
        },
      };
    },
    { category: 'db', slowThresholdMs: 3000 }
  );
}

export async function openNoteAttachment(note) {
  const loaded = await loadNoteAttachment(note);
  if (!loaded) return;

  try {
    await openAttachmentOnPlatform(loaded);
  } finally {
    if (isNativeMobile()) {
      loaded.revoke();
    } else {
      setTimeout(loaded.revoke, 60000);
    }
  }
}

export async function downloadNoteAttachment(note, preloaded = null) {
  const loaded = preloaded?.url ? preloaded : await loadNoteAttachment(note);
  if (!loaded) return { savedTo: 'none', fileName: note?.attachmentName || 'attachment' };

  try {
    return await downloadAttachmentOnPlatform({
      url: loaded.url,
      name: loaded.name || note?.attachmentName || 'attachment',
    });
  } finally {
    if (!preloaded) {
      if (isNativeMobile()) {
        loaded.revoke();
      } else {
        setTimeout(loaded.revoke, 60000);
      }
    }
  }
}

export async function deleteNoteAttachment(attachmentPath, attachmentId) {
  evictAttachmentCacheEntry(attachmentId, null);
  return trackOperation(
    'attachment.delete',
    async () => {
      if (attachmentPath && storage) {
        try {
          await deleteObject(ref(storage, attachmentPath));
        } catch (error) {
          if (error?.code !== 'storage/object-not-found') {
            // Ignore non-fatal storage cleanup issues
          }
        }
      }

      if (attachmentId && db) {
        try {
          const chunksSnap = await getDocs(
            collection(db, ATTACHMENTS_COLLECTION, attachmentId, 'chunks')
          );
          for (const docGroup of chunkArray(chunksSnap.docs, BATCH_WRITE_LIMIT)) {
            const batch = writeBatch(db);
            for (const chunkDoc of docGroup) {
              batch.delete(chunkDoc.ref);
            }
            await batch.commit();
          }
          await deleteDoc(doc(db, ATTACHMENTS_COLLECTION, attachmentId));
        } catch {
          // Ignore cleanup errors if already removed
        }
      }
    },
    { category: 'db' }
  );
}

function subscribeWithIndexFallback(indexedQuery, fallbackQuery, onSnap, onErr, label) {
  let activeUnsub = () => {};
  let fellBack = false;

  const attach = (q) => {
    activeUnsub = onSnapshot(
      q,
      onSnap,
      (error) => {
        if (!fellBack && error?.code === 'failed-precondition') {
          fellBack = true;
          logEvent('warn', 'db-index', `Missing composite index for ${label}; falling back to un-ordered query. Deploy firestore.indexes.json.`);
          activeUnsub();
          attach(fallbackQuery);
          return;
        }
        onErr?.(error);
      }
    );
  };

  attach(indexedQuery);
  return () => activeUnsub();
}

export function subscribeToUserNotes(uid, userEmail, onNotes, onError) {
  if (!uid || !isFirebaseConfigured || !db) {
    onNotes([]);
    return () => {};
  }

  const normalizedEmail = typeof userEmail === 'string' ? userEmail.trim().toLowerCase() : '';
  let ownDocs = [];
  let sharedDocs = [];
  let ownReady = false;
  let sharedReady = !normalizedEmail;

  const emitMerged = () => {
    if (!ownReady && !sharedReady) return;
    const byId = new Map();
    for (const item of sharedDocs) {
      byId.set(item.id, { ...item, isShared: item.uid !== uid });
    }
    for (const item of ownDocs) {
      byId.set(item.id, { ...item, isShared: false });
    }
    onNotes(Array.from(byId.values()));
  };

  const releaseOwn = registerListener(`notes:own:${uid}`, { collection: NOTES_COLLECTION });
  const ownIndexed = query(
    collection(db, NOTES_COLLECTION),
    where('uid', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(NOTES_QUERY_LIMIT)
  );
  const ownFallback = query(
    collection(db, NOTES_COLLECTION),
    where('uid', '==', uid),
    limit(NOTES_QUERY_LIMIT)
  );

  const unsubOwn = subscribeWithIndexFallback(
    ownIndexed,
    ownFallback,
    (snapshot) => {
      ownDocs = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      ownReady = true;
      emitMerged();
    },
    (error) => {
      logEvent('error', 'db', 'Own notes listener error', { error: error?.message });
      if (onError) onError(error);
    },
    'notes(uid,updatedAt)'
  );

  let unsubShared = () => {};
  let releaseShared = () => {};
  if (normalizedEmail) {
    releaseShared = registerListener(`notes:shared:${normalizedEmail}`, {
      collection: NOTES_COLLECTION,
    });
    const sharedIndexed = query(
      collection(db, NOTES_COLLECTION),
      where('sharedWith', 'array-contains', normalizedEmail),
      orderBy('updatedAt', 'desc'),
      limit(SHARED_NOTES_QUERY_LIMIT)
    );
    const sharedFallback = query(
      collection(db, NOTES_COLLECTION),
      where('sharedWith', 'array-contains', normalizedEmail),
      limit(SHARED_NOTES_QUERY_LIMIT)
    );

    unsubShared = subscribeWithIndexFallback(
      sharedIndexed,
      sharedFallback,
      (snapshot) => {
        sharedDocs = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        sharedReady = true;
        emitMerged();
      },
      (err) => {
        logEvent('warn', 'db', 'Shared notes listener error', { error: err?.message });
        sharedDocs = [];
        sharedReady = true;
        emitMerged();
        if (onError) onError(err);
      },
      'notes(sharedWith,updatedAt)'
    );
  }

  return () => {
    unsubOwn();
    unsubShared();
    releaseOwn();
    releaseShared();
  };
}

export async function createNote(
  uid,
  {
    title,
    content,
    category = 'Study',
    pinned = false,
    attachmentFile = null,
    folderId = '',
    folderName = '',
    sharedWith = [],
    ownerEmail = '',
    ownerName = '',
    onProgress = null,
  }
) {
  assertDbReady();

  return trackOperation(
    'note.create',
    async () => {
      const normalizedOwnerEmail = ownerEmail.trim().toLowerCase();
      const members = normalizeSharedEmails(sharedWith).filter(
        (email) => email !== normalizedOwnerEmail
      );

      let attachmentMeta = null;
      if (attachmentFile) {
        attachmentMeta = await uploadNoteAttachment(uid, attachmentFile, members, onProgress);
      }

      const finalCategory = NOTE_CATEGORIES.includes(category) ? category : 'Study';
      const cleanFolderId = finalCategory === 'Study' ? (folderId || '').trim() : '';
      const cleanFolderName = finalCategory === 'Study' ? (folderName || '').trim().slice(0, 60) : '';

      const payload = {
        uid,
        title: title.trim(),
        content: (content || '').trim(),
        category: finalCategory,
        pinned: Boolean(pinned),
        sharedWith: members,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        ...(cleanFolderId ? { folderId: cleanFolderId } : {}),
        ...(cleanFolderName ? { folderName: cleanFolderName } : {}),
        ...(normalizedOwnerEmail ? { ownerEmail: normalizedOwnerEmail } : {}),
        ...(ownerName.trim() ? { ownerName: ownerName.trim().slice(0, 120) } : {}),
        ...(attachmentMeta || {}),
      };

      try {
        const docRef = await withTimeout(
          addDoc(collection(db, NOTES_COLLECTION), payload),
          10000,
          'Saving timed out. Make sure Cloud Firestore is created and firestore.rules are published.'
        );
        return docRef.id;
      } catch (error) {
        if (attachmentMeta) {
          await deleteNoteAttachment(attachmentMeta.attachmentPath, attachmentMeta.attachmentId);
        }
        throw new Error(formatFirebaseSaveError(error, 'save note'));
      }
    },
    { category: 'db', slowThresholdMs: 1200 }
  );
}

export async function updateNote(uid, noteId, updates) {
  assertDbReady();

  return trackOperation(
    'note.update',
    async () => {
      const payload = {
        updatedAt: serverTimestamp(),
      };

      if (typeof updates.title === 'string') {
        payload.title = updates.title.trim();
      }
      if (typeof updates.content === 'string') {
        payload.content = updates.content.trim();
      }
      if (typeof updates.category === 'string' && NOTE_CATEGORIES.includes(updates.category)) {
        payload.category = updates.category;
      }
      if (updates.category && updates.category !== 'Study') {
        payload.folderId = deleteField();
        payload.folderName = deleteField();
      } else if (typeof updates.folderId === 'string') {
        if (updates.folderId.trim()) {
          payload.folderId = updates.folderId.trim();
          payload.folderName = (updates.folderName || '').trim().slice(0, 60);
        } else {
          payload.folderId = deleteField();
          payload.folderName = deleteField();
        }
      }
      if (typeof updates.pinned === 'boolean') {
        payload.pinned = updates.pinned;
      }

      let members = null;
      if (Array.isArray(updates.sharedWith)) {
        const ownerEmail = (updates.ownerEmail || '').trim().toLowerCase();
        members = normalizeSharedEmails(updates.sharedWith).filter(
          (email) => email !== ownerEmail
        );
        payload.sharedWith = members;
      }
      if (typeof updates.ownerEmail === 'string' && updates.ownerEmail.trim()) {
        payload.ownerEmail = updates.ownerEmail.trim().toLowerCase();
      }
      if (typeof updates.ownerName === 'string' && updates.ownerName.trim()) {
        payload.ownerName = updates.ownerName.trim().slice(0, 120);
      }

      let newlyUploaded = null;
      let shouldDeletePreviousAfterUpdate = false;

      if (updates.attachmentFile) {
        newlyUploaded = await uploadNoteAttachment(
          uid,
          updates.attachmentFile,
          members || [],
          updates.onProgress || null
        );
        payload.attachmentName = newlyUploaded.attachmentName;
        if (newlyUploaded.attachmentUrl) {
          payload.attachmentUrl = newlyUploaded.attachmentUrl;
          payload.attachmentPath = newlyUploaded.attachmentPath;
          payload.attachmentId = deleteField();
        } else if (newlyUploaded.attachmentId) {
          payload.attachmentId = newlyUploaded.attachmentId;
          payload.attachmentUrl = deleteField();
          payload.attachmentPath = deleteField();
        }
        shouldDeletePreviousAfterUpdate = Boolean(
          updates.previousAttachmentPath || updates.previousAttachmentId
        );
      } else if (updates.removeAttachment) {
        payload.attachmentName = deleteField();
        payload.attachmentUrl = deleteField();
        payload.attachmentPath = deleteField();
        payload.attachmentId = deleteField();
        shouldDeletePreviousAfterUpdate = Boolean(
          updates.previousAttachmentPath || updates.previousAttachmentId
        );
      } else if (updates.previousAttachmentId && members) {
        await updateDoc(doc(db, ATTACHMENTS_COLLECTION, updates.previousAttachmentId), {
          sharedWith: members,
        }).catch(() => {});
      }

      try {
        await withTimeout(
          updateDoc(doc(db, NOTES_COLLECTION, noteId), payload),
          10000,
          'Updating timed out. Make sure Cloud Firestore is created and firestore.rules are published.'
        );
      } catch (error) {
        if (newlyUploaded) {
          await deleteNoteAttachment(newlyUploaded.attachmentPath, newlyUploaded.attachmentId);
        }
        throw new Error(formatFirebaseSaveError(error, 'update note'));
      }

      if (shouldDeletePreviousAfterUpdate) {
        await deleteNoteAttachment(updates.previousAttachmentPath, updates.previousAttachmentId);
      }
    },
    { category: 'db', slowThresholdMs: 1200 }
  );
}

export async function togglePinNote(noteId, currentPinned) {
  assertDbReady();
  return trackOperation(
    'note.togglePin',
    () =>
      updateDoc(doc(db, NOTES_COLLECTION, noteId), {
        pinned: !currentPinned,
        updatedAt: serverTimestamp(),
      }),
    { category: 'db' }
  );
}

export async function deleteNote(noteId, attachmentPath = null, attachmentId = null) {
  assertDbReady();
  return trackOperation(
    'note.delete',
    async () => {
      if (attachmentPath || attachmentId) {
        await deleteNoteAttachment(attachmentPath, attachmentId);
      }
      await deleteDoc(doc(db, NOTES_COLLECTION, noteId));
    },
    { category: 'db' }
  );
}
