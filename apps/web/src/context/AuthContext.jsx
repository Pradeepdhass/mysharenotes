import { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '@notenest/shared/firebase/config';
import { clearAttachmentPreviewCache } from '@notenest/shared/services/noteService';
import { syncUserProfile } from '@notenest/shared/services/userService';

const AuthContext = createContext(null);

const FIREBASE_ERROR_MESSAGES = {
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/invalid-credential': 'Incorrect email or password. Please try again.',
  'auth/user-not-found': 'No account found with this email address.',
  'auth/wrong-password': 'Incorrect password. Please try again.',
  'auth/weak-password': 'Password must be at least 6 characters long.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/user-disabled': 'This account has been disabled. Contact support for help.',
  'auth/requires-recent-login': 'Please sign in again to complete this action.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
  'auth/operation-not-allowed': 'Email/Password sign-in is not enabled in Firebase Console.',
};

export function getAuthErrorMessage(error) {
  if (!error) return 'An unexpected authentication error occurred.';
  if (error.code && FIREBASE_ERROR_MESSAGES[error.code]) {
    return FIREBASE_ERROR_MESSAGES[error.code];
  }
  return error.message || 'Authentication failed. Please try again.';
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(isFirebaseConfigured);
  const [, setProfileVersion] = useState(0);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setLoading(false);
      if (currentUser) {
        syncUserProfile(currentUser);
      }
    });

    return () => unsubscribe();
  }, []);

  const ensureConfigured = () => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error(
        'Firebase is not configured. Add your VITE_FIREBASE_* keys to .env and restart the dev server.'
      );
    }
  };

  const register = async (fullName, email, password) => {
    ensureConfigured();
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = fullName.trim();
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
      await credential.user.reload();
      setUser(auth.currentUser);
      setProfileVersion((v) => v + 1);
    }
    await syncUserProfile(auth.currentUser || credential.user);
    return auth.currentUser || credential.user;
  };

  const login = async (email, password) => {
    ensureConfigured();
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return credential.user;
  };

  const logout = async () => {
    ensureConfigured();
    clearAttachmentPreviewCache();
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
    await signOut(auth);
  };

  const value = {
    user,
    loading,
    isFirebaseConfigured,
    register,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
