import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config.js';
import { logEvent, registerListener, trackOperation } from './telemetry.js';

const USERS_COLLECTION = 'users';
const DIRECTORY_COLLECTION = 'userDirectory';
const MAX_SAVED_FRIENDS = 100;
const DIRECTORY_INITIAL_LIMIT = 30;
const DIRECTORY_SEARCH_LIMIT = 15;
const PROFILE_SYNC_KEY = 'notenest-profile-sync';

function normalizeEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

export async function syncUserProfile(user) {
  if (!user?.uid || !user?.email || !isFirebaseConfigured || !db) return;

  const email = normalizeEmail(user.email);
  const displayName = (user.displayName || email.split('@')[0] || 'Student')
    .trim()
    .slice(0, 120);

  const fingerprint = `${user.uid}|${email}|${displayName}`;
  if (typeof sessionStorage !== 'undefined') {
    if (sessionStorage.getItem(PROFILE_SYNC_KEY) === fingerprint) {
      return;
    }
  }

  const profileData = {
    uid: user.uid,
    email,
    displayName,
    updatedAt: serverTimestamp(),
  };

  await trackOperation(
    'user.syncProfile',
    () =>
      Promise.all([
        setDoc(doc(db, USERS_COLLECTION, user.uid), profileData, { merge: true }).catch(() => {}),
        setDoc(doc(db, DIRECTORY_COLLECTION, user.uid), profileData, { merge: true }).catch(() => {}),
      ]),
    { category: 'db' }
  );

  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem(PROFILE_SYNC_KEY, fingerprint);
  }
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

  await trackOperation(
    'user.saveFriends',
    () =>
      setDoc(
        doc(db, USERS_COLLECTION, user.uid),
        {
          uid: user.uid,
          email: ownEmail,
          displayName,
          friends: nextFriends,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {}),
    { category: 'db' }
  );
}

/**
 * Bounded prefix search over userDirectory so friend lookup scales to large user bases
 * without streaming the entire collection to every connected client.
 */
export async function searchUserDirectory(searchText, ownUid, maxResults = DIRECTORY_SEARCH_LIMIT) {
  const cleaned = normalizeEmail(searchText);
  if (!cleaned || !isFirebaseConfigured || !db) return [];

  return trackOperation(
    'userDirectory.search',
    async () => {
      const prefixQuery = query(
        collection(db, DIRECTORY_COLLECTION),
        where('email', '>=', cleaned),
        where('email', '<=', `${cleaned}\uf8ff`),
        limit(maxResults)
      );
      const snapshot = await getDocs(prefixQuery);
      return snapshot.docs
        .map((d) => d.data())
        .filter((u) => u && u.email && u.uid !== ownUid);
    },
    { category: 'db' }
  );
}

export function subscribeToUserConnections(uid, onProfile, onDirectory) {
  if (!uid || !isFirebaseConfigured || !db) {
    onProfile?.({ friends: [] });
    onDirectory?.([]);
    return () => {};
  }

  const releaseProfileListener = registerListener(`users:${uid}`, { collection: USERS_COLLECTION });
  const unsubProfile = onSnapshot(
    doc(db, USERS_COLLECTION, uid),
    (docSnap) => {
      if (docSnap.exists()) {
        onProfile?.(docSnap.data());
      } else {
        onProfile?.({ friends: [] });
      }
    },
    (err) => {
      logEvent('warn', 'db', 'Profile listener error', { error: err?.message });
      onProfile?.({ friends: [] });
    }
  );

  let cancelled = false;
  // Fetch a bounded initial directory page once instead of an unbounded live collection snapshot.
  trackOperation(
    'userDirectory.initialFetch',
    async () => {
      const dirQuery = query(
        collection(db, DIRECTORY_COLLECTION),
        orderBy('email', 'asc'),
        limit(DIRECTORY_INITIAL_LIMIT)
      );
      const snapshot = await getDocs(dirQuery);
      if (cancelled) return;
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
    { category: 'db' }
  ).catch((err) => {
    logEvent('warn', 'db', 'Directory initial fetch failed', { error: err?.message });
    if (!cancelled) onDirectory?.([]);
  });

  return () => {
    cancelled = true;
    unsubProfile();
    releaseProfileListener();
  };
}
