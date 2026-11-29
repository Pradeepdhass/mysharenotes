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
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from '../firebase/config.js';
import { chunkArray } from './concurrency.js';
import { logEvent, registerListener, trackBlobUrl, trackOperation } from './telemetry.js';

export const NOTE_CATEGORIES = ['Personal', 'Work', 'Study', 'Ideas'];
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export const MAX_SHARED_MEMBERS = 50;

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
const CHUNK_CHAR_SIZE = 600000;
const STORAGE_SKIP_KEY = 'notenest-skip-storage';
const NOTES_QUERY_LIMIT = 500;
const SHARED_NOTES_QUERY_LIMIT = 250;
const BATCH_WRITE_LIMIT = 450;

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
]);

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
    /\.(png|jpe?g|gif|webp)$/i.test(normalizedName)
  ) {
    return 'image';
  }
  return 'download';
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

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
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

async function uploadAttachmentToFirestore(uid, file, sharedWith = []) {
  assertDbReady();
  const buffer = await file.arrayBuffer();
  const base64 = uint8ToBase64(new Uint8Array(buffer));

  const chunks = [];
  for (let offset = 0; offset < base64.length; offset += CHUNK_CHAR_SIZE) {
    chunks.push(base64.slice(offset, offset + CHUNK_CHAR_SIZE));
  }
  if (chunks.length === 0) {
    chunks.push('');
  }

  const attachmentRef = doc(collection(db, ATTACHMENTS_COLLECTION));
  await withTimeout(
    setDoc(attachmentRef, {
      uid,
      sharedWith: normalizeSharedEmails(sharedWith),
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      chunkCount: chunks.length,
      createdAt: serverTimestamp(),
    }),
    10000,
    'Saving attachment metadata timed out. Publish the latest firestore.rules in Firebase Console.'
  );

  try {
    await Promise.all(
      chunks.map((chunkData, index) =>
        setDoc(doc(db, ATTACHMENTS_COLLECTION, attachmentRef.id, 'chunks', String(index)), {
          uid,
          index,
          data: chunkData,
        })
      )
    );
  } catch (err) {
    await deleteDoc(attachmentRef).catch(() => {});
    throw err;
  }

  return {
    attachmentName: file.name,
    attachmentId: attachmentRef.id,
  };
}

export async function uploadNoteAttachment(uid, file, sharedWith = []) {
  if (!uid) throw new Error('You must be signed in to upload files.');
  if (!file) return null;

  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Attachment must be smaller than 3 MB.');
  }

  return trackOperation(
    'attachment.upload',
    async () => {
      const skipStorage =
        typeof sessionStorage !== 'undefined' && sessionStorage.getItem(STORAGE_SKIP_KEY) === '1';

      if (storage && !skipStorage) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const attachmentPath = `users/${uid}/notes/${Date.now()}_${safeName}`;
        const fileRef = ref(storage, attachmentPath);

        try {
          await withTimeout(
            uploadBytes(fileRef, file, {
              contentType: file.type || 'application/octet-stream',
            }),
            3500,
            'Storage unavailable'
          );
          const attachmentUrl = await withTimeout(
            getDownloadURL(fileRef),
            3500,
            'Storage URL unavailable'
          );

          return {
            attachmentName: file.name,
            attachmentUrl,
            attachmentPath,
          };
        } catch {
          logEvent('warn', 'storage', 'Firebase Storage unavailable; caching fallback to Firestore chunks');
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(STORAGE_SKIP_KEY, '1');
          }
        }
      }

      try {
        return await uploadAttachmentToFirestore(uid, file, sharedWith);
      } catch (error) {
        throw new Error(formatFirebaseSaveError(error, 'save attachment'));
      }
    },
    { category: 'storage', slowThresholdMs: 1500 }
  );
}

export async function loadNoteAttachment(note) {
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
      revoke: () => {},
    };
  }

  if (!note.attachmentId) return null;
  assertDbReady();

  return trackOperation(
    'attachment.load',
    async () => {
      try {
        const metaSnap = await getDoc(doc(db, ATTACHMENTS_COLLECTION, note.attachmentId));
        if (!metaSnap.exists()) {
          throw new Error('Attachment was not found.');
        }

        const meta = metaSnap.data();
        const chunksCollection = collection(db, ATTACHMENTS_COLLECTION, note.attachmentId, 'chunks');
        const chunksQuery = !note.isShared && meta?.uid
          ? query(chunksCollection, where('uid', '==', meta.uid))
          : chunksCollection;
        const chunksSnap = await getDocs(chunksQuery);

        const ordered = chunksSnap.docs
          .map((d) => ({ index: Number(d.id), ...d.data() }))
          .sort((a, b) => a.index - b.index);

        const base64 = ordered.map((c) => c.data || '').join('');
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

        const blob = base64ToBlob(base64, safeBlobType);
        const objectUrl = URL.createObjectURL(blob);
        const untrackBlob = trackBlobUrl(objectUrl);

        return {
          url: objectUrl,
          name: fileName,
          mimeType: safeBlobType,
          previewKind,
          revoke: () => {
            untrackBlob();
            URL.revokeObjectURL(objectUrl);
          },
        };
      } catch (error) {
        if (error?.message === 'Attachment was not found.') {
          throw error;
        }
        throw new Error(formatFirebaseSaveError(error, 'load attachment'));
      }
    },
    { category: 'db', slowThresholdMs: 1200 }
  );
}

export async function openNoteAttachment(note) {
  const loaded = await loadNoteAttachment(note);
  if (!loaded) return;

  if (loaded.previewKind === 'download') {
    const link = document.createElement('a');
    link.href = loaded.url;
    link.download = loaded.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } else {
    const opened = window.open(loaded.url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      const link = document.createElement('a');
      link.href = loaded.url;
      link.download = loaded.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  }

  setTimeout(loaded.revoke, 60000);
}

export async function deleteNoteAttachment(attachmentPath, attachmentId) {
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
        attachmentMeta = await uploadNoteAttachment(uid, attachmentFile, members);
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

      if (updates.attachmentFile) {
        await deleteNoteAttachment(updates.previousAttachmentPath, updates.previousAttachmentId);
        const uploaded = await uploadNoteAttachment(uid, updates.attachmentFile, members || []);
        payload.attachmentName = uploaded.attachmentName;
        if (uploaded.attachmentUrl) {
          payload.attachmentUrl = uploaded.attachmentUrl;
          payload.attachmentPath = uploaded.attachmentPath;
          payload.attachmentId = deleteField();
        } else if (uploaded.attachmentId) {
          payload.attachmentId = uploaded.attachmentId;
          payload.attachmentUrl = deleteField();
          payload.attachmentPath = deleteField();
        }
      } else if (updates.removeAttachment) {
        await deleteNoteAttachment(updates.previousAttachmentPath, updates.previousAttachmentId);
        payload.attachmentName = deleteField();
        payload.attachmentUrl = deleteField();
        payload.attachmentPath = deleteField();
        payload.attachmentId = deleteField();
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
        throw new Error(formatFirebaseSaveError(error, 'update note'));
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
