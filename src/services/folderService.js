import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config.js';
import { chunkArray } from './concurrency.js';
import { normalizeSharedEmails } from './noteService.js';
import { logEvent, registerListener, trackOperation } from './telemetry.js';

const FOLDERS_COLLECTION = 'folders';
const NOTES_COLLECTION = 'notes';
const ATTACHMENTS_COLLECTION = 'noteAttachments';
const FOLDERS_QUERY_LIMIT = 200;
const IN_QUERY_LIMIT = 30;
const BATCH_WRITE_LIMIT = 450;

function assertDbReady() {
  if (!isFirebaseConfigured || !db) {
    throw new Error('Firebase is not configured. Check your .env file.');
  }
}

function formatFolderError(error, fallback) {
  if (error?.code === 'permission-denied' || /insufficient permissions/i.test(error?.message || '')) {
    return 'Permission denied. Publish the latest firestore.rules in Firebase Console → Firestore → Rules.';
  }
  return error?.message || fallback;
}

function collectDescendantIds(rootId, allFolders) {
  const ids = [rootId];
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const folder of allFolders) {
      if (folder.parentId === current && !ids.includes(folder.id)) {
        ids.push(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return ids;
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

async function queryNotesInFolders(uid, folderIds) {
  if (!folderIds || folderIds.length === 0) return [];
  const idChunks = chunkArray(folderIds, IN_QUERY_LIMIT);

  try {
    const snapshots = await Promise.all(
      idChunks.map((ids) =>
        getDocs(
          query(
            collection(db, NOTES_COLLECTION),
            where('uid', '==', uid),
            where('folderId', 'in', ids)
          )
        )
      )
    );
    return snapshots.flatMap((snap) => snap.docs);
  } catch (error) {
    if (error?.code === 'failed-precondition') {
      logEvent('warn', 'db-index', 'Missing (uid, folderId) composite index; falling back to uid scan. Deploy firestore.indexes.json.');
      const notesSnap = await getDocs(
        query(collection(db, NOTES_COLLECTION), where('uid', '==', uid))
      );
      return notesSnap.docs.filter((d) => folderIds.includes(d.data().folderId));
    }
    throw error;
  }
}

async function commitBatchedUpdates(operations) {
  if (!operations || operations.length === 0) return;
  for (const group of chunkArray(operations, BATCH_WRITE_LIMIT)) {
    const batch = writeBatch(db);
    for (const op of group) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
  }
}

export function subscribeToStudyFolders(uid, userEmail, onFolders, onError) {
  if (!uid || !isFirebaseConfigured || !db) {
    onFolders([]);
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
    const sorted = Array.from(byId.values()).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
    );
    onFolders(sorted);
  };

  const releaseOwn = registerListener(`folders:own:${uid}`, { collection: FOLDERS_COLLECTION });
  const ownIndexed = query(
    collection(db, FOLDERS_COLLECTION),
    where('uid', '==', uid),
    orderBy('name', 'asc'),
    limit(FOLDERS_QUERY_LIMIT)
  );
  const ownFallback = query(
    collection(db, FOLDERS_COLLECTION),
    where('uid', '==', uid),
    limit(FOLDERS_QUERY_LIMIT)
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
      logEvent('error', 'db', 'Folders own listener error', { error: error?.message });
      if (onError) onError(error);
    },
    'folders(uid,name)'
  );

  let unsubShared = () => {};
  let releaseShared = () => {};
  if (normalizedEmail) {
    releaseShared = registerListener(`folders:shared:${normalizedEmail}`, {
      collection: FOLDERS_COLLECTION,
    });
    const sharedIndexed = query(
      collection(db, FOLDERS_COLLECTION),
      where('sharedWith', 'array-contains', normalizedEmail),
      orderBy('name', 'asc'),
      limit(FOLDERS_QUERY_LIMIT)
    );
    const sharedFallback = query(
      collection(db, FOLDERS_COLLECTION),
      where('sharedWith', 'array-contains', normalizedEmail),
      limit(FOLDERS_QUERY_LIMIT)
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
        logEvent('warn', 'db', 'Folders shared listener error', { error: err?.message });
        sharedDocs = [];
        sharedReady = true;
        emitMerged();
      },
      'folders(sharedWith,name)'
    );
  }

  return () => {
    unsubOwn();
    unsubShared();
    releaseOwn();
    releaseShared();
  };
}

export async function createStudyFolder(
  uid,
  { name, parentId = '', sharedWith = [], ownerEmail = '', ownerName = '' }
) {
  assertDbReady();
  const trimmed = (name || '').trim();
  if (!trimmed) {
    throw new Error('Folder name is required.');
  }
  if (trimmed.length > 60) {
    throw new Error('Folder name must be 60 characters or fewer.');
  }

  const cleanParentId = typeof parentId === 'string' ? parentId.trim() : '';
  const cleanOwnerEmail = (ownerEmail || '').trim().toLowerCase();
  const members = normalizeSharedEmails(sharedWith).filter(
    (email) => email !== cleanOwnerEmail
  );

  try {
    return await trackOperation(
      'folder.create',
      async () => {
        const docRef = await addDoc(collection(db, FOLDERS_COLLECTION), {
          uid,
          name: trimmed,
          category: 'Study',
          sharedWith: members,
          ...(cleanParentId ? { parentId: cleanParentId } : {}),
          ...(cleanOwnerEmail ? { ownerEmail: cleanOwnerEmail } : {}),
          ...(ownerName.trim() ? { ownerName: ownerName.trim().slice(0, 120) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        return { id: docRef.id, name: trimmed, parentId: cleanParentId, sharedWith: members };
      },
      { category: 'db' }
    );
  } catch (error) {
    throw new Error(formatFolderError(error, 'Could not create folder.'));
  }
}

export async function updateStudyFolder(
  uid,
  folderId,
  { name, sharedWith = [], previousSharedWith = [], ownerEmail = '', ownerName = '' },
  allFolders = []
) {
  assertDbReady();
  const trimmed = (name || '').trim();
  if (!trimmed) {
    throw new Error('Folder name is required.');
  }
  if (trimmed.length > 60) {
    throw new Error('Folder name must be 60 characters or fewer.');
  }

  const cleanOwnerEmail = (ownerEmail || '').trim().toLowerCase();
  const nextMembers = normalizeSharedEmails(sharedWith).filter(
    (email) => email !== cleanOwnerEmail
  );
  const prevMembers = normalizeSharedEmails(previousSharedWith);

  const addedMembers = nextMembers.filter((e) => !prevMembers.includes(e));
  const removedMembers = prevMembers.filter((e) => !nextMembers.includes(e));
  const targetFolderIds = collectDescendantIds(folderId, allFolders);

  const mergeMembers = (existing = []) => {
    const base = normalizeSharedEmails(existing).filter((e) => !removedMembers.includes(e));
    return normalizeSharedEmails([...base, ...addedMembers]).filter(
      (e) => e !== cleanOwnerEmail
    );
  };

  try {
    await trackOperation(
      'folder.updateCascade',
      async () => {
        await updateDoc(doc(db, FOLDERS_COLLECTION, folderId), {
          name: trimmed,
          sharedWith: nextMembers,
          ...(cleanOwnerEmail ? { ownerEmail: cleanOwnerEmail } : {}),
          ...(ownerName.trim() ? { ownerName: ownerName.trim().slice(0, 120) } : {}),
          updatedAt: serverTimestamp(),
        });

        // Propagate added/removed members to subfolders in batches
        const childFolderIds = targetFolderIds.filter((id) => id !== folderId);
        const folderBatchOps = [];
        if (childFolderIds.length > 0 && (addedMembers.length > 0 || removedMembers.length > 0)) {
          for (const childId of childFolderIds) {
            const child = allFolders.find((f) => f.id === childId);
            folderBatchOps.push({
              type: 'update',
              ref: doc(db, FOLDERS_COLLECTION, childId),
              data: {
                sharedWith: mergeMembers(child?.sharedWith),
                updatedAt: serverTimestamp(),
              },
            });
          }
        }

        // Targeted indexed query for notes inside this folder tree only
        const affectedNotes = await queryNotesInFolders(uid, targetFolderIds);
        const noteBatchOps = [];
        const attachmentUpdates = [];

        for (const noteSnap of affectedNotes) {
          const data = noteSnap.data();
          const noteUpdates = { updatedAt: serverTimestamp() };
          let changed = false;

          if (data.folderId === folderId && data.folderName !== trimmed) {
            noteUpdates.folderName = trimmed;
            changed = true;
          }

          if (addedMembers.length > 0 || removedMembers.length > 0) {
            const updatedNoteMembers = mergeMembers(data.sharedWith);
            noteUpdates.sharedWith = updatedNoteMembers;
            changed = true;

            if (data.attachmentId) {
              attachmentUpdates.push(
                updateDoc(doc(db, ATTACHMENTS_COLLECTION, data.attachmentId), {
                  sharedWith: updatedNoteMembers,
                }).catch(() => {})
              );
            }
          }

          if (changed) {
            noteBatchOps.push({
              type: 'update',
              ref: noteSnap.ref,
              data: noteUpdates,
            });
          }
        }

        await commitBatchedUpdates([...folderBatchOps, ...noteBatchOps]);
        if (attachmentUpdates.length > 0) {
          await Promise.all(attachmentUpdates);
        }
      },
      { category: 'db', slowThresholdMs: 1200 }
    );
  } catch (error) {
    throw new Error(formatFolderError(error, 'Could not update folder.'));
  }
}

export async function deleteStudyFolder(uid, folderId, allFolders = []) {
  assertDbReady();
  if (!uid || !folderId) return;

  const targetIds = collectDescendantIds(folderId, allFolders);

  await trackOperation(
    'folder.deleteCascade',
    async () => {
      try {
        const matching = await queryNotesInFolders(uid, targetIds);
        if (matching.length > 0) {
          await commitBatchedUpdates(
            matching.map((docSnap) => ({
              type: 'update',
              ref: docSnap.ref,
              data: {
                folderId: '',
                folderName: '',
                updatedAt: serverTimestamp(),
              },
            }))
          );
        }
      } catch {
        // Proceed with folder deletion even if unassign fails
      }

      await commitBatchedUpdates(
        targetIds.map((id) => ({
          type: 'delete',
          ref: doc(db, FOLDERS_COLLECTION, id),
        }))
      );
    },
    { category: 'db', slowThresholdMs: 1200 }
  );
}
