import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';

const USERS_COLLECTION = 'users';
const DIRECTORY_COLLECTION = 'userDirectory';
const MAX_SAVED_FRIENDS = 100;

function normalizeEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

export async function syncUserProfile(user) {
  if (!user?.uid || !user?.email || !isFirebaseConfigured || !db) return;

  const email = normalizeEmail(user.email);
  const displayName = (user.displayName || email.split('@')[0] || 'Student')
    .trim()
    .slice(0, 120);

  const profileData = {
    uid: user.uid,
    email,
    displayName,
    updatedAt: serverTimestamp(),
  };

  await Promise.all([
    setDoc(doc(db, USERS_COLLECTION, user.uid), profileData, { merge: true }).catch(() => {}),
    setDoc(doc(db, DIRECTORY_COLLECTION, user.uid), profileData, { merge: true }).catch(() => {}),
  ]);
}

export async function saveFriendsToProfile(user, currentFriends = [], newEmails = []) {
  if (!user?.uid || !user?.email || !isFirebaseConfigured || !db) return;

  const ownEmail = normalizeEmail(user.email);
  const displayName = (user.displayName || ownEmail.split('@')[0] || 'Student')
    .trim()
    .slice(0, 120);

  const merged = new Set();
  for (const item of [...currentFriends, ...newEmails]) {
    const cleaned = normalizeEmail(item);
    if (cleaned && cleaned !== ownEmail) {
      merged.add(cleaned);
    }
  }

  const nextFriends = Array.from(merged).slice(0, MAX_SAVED_FRIENDS);
  if (nextFriends.length === currentFriends.length) {
    const unchanged = nextFriends.every((email, i) => email === currentFriends[i]);
    if (unchanged) return;
  }

  await setDoc(
    doc(db, USERS_COLLECTION, user.uid),
    {
      uid: user.uid,
      email: ownEmail,
      displayName,
      friends: nextFriends,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  ).catch(() => {});
}

export function subscribeToUserConnections(uid, onProfile, onDirectory) {
  if (!uid || !isFirebaseConfigured || !db) {
    onProfile?.({ friends: [] });
    onDirectory?.([]);
    return () => {};
  }

  const unsubProfile = onSnapshot(
    doc(db, USERS_COLLECTION, uid),
    (docSnap) => {
      if (docSnap.exists()) {
        onProfile?.(docSnap.data());
      } else {
        onProfile?.({ friends: [] });
      }
    },
    () => {
      onProfile?.({ friends: [] });
    }
  );

  const unsubDirectory = onSnapshot(
    collection(db, DIRECTORY_COLLECTION),
    (snapshot) => {
      const usersList = snapshot.docs
        .map((d) => d.data())
        .filter((u) => u && u.email && u.uid !== uid)
        .sort((a, b) =>
          (a.displayName || a.email).localeCompare(b.displayName || b.email, undefined, {
            sensitivity: 'base',
          })
        );
      onDirectory?.(usersList);
    },
    () => {
      onDirectory?.([]);
    }
  );

  return () => {
    unsubProfile();
    unsubDirectory();
  };
}
