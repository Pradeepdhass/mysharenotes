import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAnalytics, isSupported } from 'firebase/analytics';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const env = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {};

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID,
};

const isPlaceholder = (value) =>
  !value ||
  typeof value !== 'string' ||
  value.trim() === '' ||
  value.startsWith('your_');

export const isFirebaseConfigured =
  !isPlaceholder(firebaseConfig.apiKey) &&
  !isPlaceholder(firebaseConfig.authDomain) &&
  !isPlaceholder(firebaseConfig.projectId) &&
  !isPlaceholder(firebaseConfig.appId);

let app = null;
let auth = null;
let db = null;
let storage = null;
let analytics = null;
let dbCacheMode = 'unconfigured';

function createFirestoreClient(firebaseApp) {
  try {
    const client = initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
    dbCacheMode = 'persistent-multi-tab';
    return client;
  } catch {
    try {
      const client = initializeFirestore(firebaseApp, {
        localCache: memoryLocalCache(),
      });
      dbCacheMode = 'memory-fallback';
      return client;
    } catch {
      dbCacheMode = 'default-existing';
      return getFirestore(firebaseApp);
    }
  }
}

if (isFirebaseConfigured) {
  const isExisting = getApps().length > 0;
  app = isExisting ? getApp() : initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = isExisting ? getFirestore(app) : createFirestoreClient(app);
  if (isExisting && dbCacheMode === 'unconfigured') {
    dbCacheMode = 'persistent-multi-tab';
  }
  storage = getStorage(app);
  storage.maxUploadRetryTime = 2500;
  storage.maxOperationRetryTime = 2500;

  if (typeof window !== 'undefined' && !isPlaceholder(firebaseConfig.measurementId)) {
    isSupported()
      .then((supported) => {
        if (supported) {
          analytics = getAnalytics(app);
        }
      })
      .catch(() => {});
  }
}

export function getDbConnectionInfo() {
  return {
    configured: isFirebaseConfigured,
    connected: Boolean(db),
    cacheMode: dbCacheMode,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    projectId: firebaseConfig.projectId || null,
  };
}

export { app, auth, db, storage, analytics };
