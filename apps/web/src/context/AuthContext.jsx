import { createContext, useContext, useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '@notenest/shared/firebase/config';
import { clearAttachmentPreviewCache } from '@notenest/shared/services/noteService';
import { syncUserProfile } from '@notenest/shared/services/userService';

const AuthContext = createContext(null);

const FIREBASE_ERROR_MESSAGES = {
  'auth/email-already-in-use': 'An account with this email already exists. Try signing in instead.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/missing-email': 'Please enter your email address.',
  'auth/invalid-credential': 'Incorrect email or password. Please check your details and try again.',
  'auth/user-not-found': 'No account found with this email address.',
  'auth/wrong-password': 'Incorrect password. Please try again or reset your password.',
  'auth/weak-password': 'Password must be at least 6 characters long.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/user-disabled': 'This account has been disabled. Contact support for help.',
  'auth/requires-recent-login': 'Please sign in again to complete this action.',
  'auth/network-request-failed': 'Network error. Check your internet connection and try again.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase Console.',
  'auth/popup-closed-by-user': 'Sign-in popup was closed before completing. Please try again.',
  'auth/popup-blocked': 'Sign-in popup was blocked by your browser. Please allow popups and try again.',
  'auth/cancelled-popup-request': 'Sign-in request was cancelled. Please try again.',
  'auth/account-exists-with-different-credential':
    'An account already exists with this email using a different sign-in method.',
  'auth/unauthorized-domain':
    'This domain is not authorized for sign-in. Add it in Firebase Console → Authentication → Settings.',
  'auth/invalid-action-code': 'This reset or verification link is invalid or has already been used.',
  'auth/expired-action-code': 'This link has expired. Please request a new one.',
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

  const applyPersistence = async (rememberMe) => {
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
    } catch {
      // Some restricted browsers block persistence changes; continue with default persistence.
    }
  };

  const register = async (fullName, email, password) => {
    ensureConfigured();
    await applyPersistence(true);
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = fullName.trim();
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
      await credential.user.reload();
      setUser(auth.currentUser);
      setProfileVersion((v) => v + 1);
    }
    await syncUserProfile(auth.currentUser || credential.user);

    let verificationSent = false;
    try {
      await sendEmailVerification(auth.currentUser || credential.user);
      verificationSent = true;
    } catch {
      verificationSent = false;
    }

    return { user: auth.currentUser || credential.user, verificationSent };
  };

  const login = async (email, password, rememberMe = true) => {
    ensureConfigured();
    await applyPersistence(rememberMe);
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return credential.user;
  };

  const loginWithGoogle = async (rememberMe = true) => {
    ensureConfigured();
    await applyPersistence(rememberMe);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    await syncUserProfile(credential.user);
    return credential.user;
  };

  const resetPassword = async (email) => {
    ensureConfigured();
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerificationEmail = async () => {
    ensureConfigured();
    if (!auth.currentUser) {
      throw new Error('Please sign in first to resend the verification email.');
    }
    await sendEmailVerification(auth.currentUser);
  };

  const updateDisplayName = async (fullName) => {
    ensureConfigured();
    if (!auth.currentUser) {
      throw new Error('Please sign in first to update your profile.');
    }
    const trimmedName = String(fullName || '').trim().slice(0, 120);
    if (trimmedName.length < 2) {
      throw new Error('Display name must be at least 2 characters.');
    }
    await updateProfile(auth.currentUser, { displayName: trimmedName });
    await auth.currentUser.reload();
    setUser(auth.currentUser);
    setProfileVersion((v) => v + 1);
    await syncUserProfile(auth.currentUser);
    return auth.currentUser;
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
    loginWithGoogle,
    resetPassword,
    resendVerificationEmail,
    updateDisplayName,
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
