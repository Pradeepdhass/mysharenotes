import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { normalizeSharedEmails } from './noteService';

const FOLDERS_COLLECTION = 'folders';
const NOTES_COLLECTION = 'notes';
const ATTACHMENTS_COLLECTION = 'noteAttachments';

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

  const ownQuery = query(
    collection(db, FOLDERS_COLLECTION),
    where('uid', '==', uid)
  );

  const unsubOwn = onSnapshot(
    ownQuery,
    (snapshot) => {
      ownDocs = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      ownReady = true;
      emitMerged();
    },
    (error) => {
      if (onError) onError(error);
    }
  );

  let unsubShared = () => {};
  if (normalizedEmail) {
    const sharedQuery = query(
      collection(db, FOLDERS_COLLECTION),
      where('sharedWith', 'array-contains', normalizedEmail)
    );

    unsubShared = onSnapshot(
      sharedQuery,
      (snapshot) => {
        sharedDocs = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        sharedReady = true;
        emitMerged();
      },
      () => {
        sharedDocs = [];
        sharedReady = true;
        emitMerged();
      }
    );
  }

  return () => {
    unsubOwn();
    unsubShared();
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
    await updateDoc(doc(db, FOLDERS_COLLECTION, folderId), {
      name: trimmed,
      sharedWith: nextMembers,
      ...(cleanOwnerEmail ? { ownerEmail: cleanOwnerEmail } : {}),
      ...(ownerName.trim() ? { ownerName: ownerName.trim().slice(0, 120) } : {}),
      updatedAt: serverTimestamp(),
    });

    // Propagate added/removed members to subfolders
    const childFolderIds = targetFolderIds.filter((id) => id !== folderId);
    if (childFolderIds.length > 0 && (addedMembers.length > 0 || removedMembers.length > 0)) {
      await Promise.all(
        childFolderIds.map((childId) => {
          const child = allFolders.find((f) => f.id === childId);
          return updateDoc(doc(db, FOLDERS_COLLECTION, childId), {
            sharedWith: mergeMembers(child?.sharedWith),
            updatedAt: serverTimestamp(),
          });
        })
      );
    }

    // Propagate folder rename and member changes to notes & attachments inside this folder tree
    const notesSnap = await getDocs(
      query(collection(db, NOTES_COLLECTION), where('uid', '==', uid))
    );
    const affectedNotes = notesSnap.docs.filter((d) =>
      targetFolderIds.includes(d.data().folderId)
    );

    if (affectedNotes.length > 0) {
      const batch = writeBatch(db);
      const attachmentUpdates = [];

      for (const noteSnap of affectedNotes) {
        const data = noteSnap.data();
        const noteUpdates = { updatedAt: serverTimestamp() };
        let changed = false;

        if (noteSnap.data().folderId === folderId && data.folderName !== trimmed) {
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
          batch.update(noteSnap.ref, noteUpdates);
        }
      }

      await batch.commit();
      if (attachmentUpdates.length > 0) {
        await Promise.all(attachmentUpdates);
      }
    }
  } catch (error) {
    throw new Error(formatFolderError(error, 'Could not update folder.'));
  }
}

export async function deleteStudyFolder(uid, folderId, allFolders = []) {
  assertDbReady();
  if (!uid || !folderId) return;

  const targetIds = collectDescendantIds(folderId, allFolders);

  try {
    const notesSnap = await getDocs(
      query(collection(db, NOTES_COLLECTION), where('uid', '==', uid))
    );
    const matching = notesSnap.docs.filter((d) => targetIds.includes(d.data().folderId));
    if (matching.length > 0) {
      const batch = writeBatch(db);
      matching.forEach((docSnap) => {
        batch.update(docSnap.ref, {
          folderId: '',
          folderName: '',
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch {
    // Proceed with folder deletion even if unassign fails
  }

  await Promise.all(
    targetIds.map((id) => deleteDoc(doc(db, FOLDERS_COLLECTION, id)))
  );
}
