import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { usePwaInstall } from '@notenest/shared/hooks/usePwaInstall';
import { clearAttachmentPreviewCache } from '@notenest/shared/services/noteService';
import { syncNativeStatusBar } from '@notenest/shared/services/capacitorConnector';
import { getAuthErrorMessage, useAuth } from '../context/AuthContext';

const THEME_STORAGE_KEY = 'notenest-theme';

export default function Settings() {
  const {
    user,
    logout,
    updateDisplayName,
    resetPassword,
    resendVerificationEmail,
  } = useAuth();
  const { canInstall, promptInstall } = usePwaInstall();
  const navigate = useNavigate();

  const currentName = user?.displayName || user?.email?.split('@')[0] || '';
  const initials = (currentName || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  const isGoogleAccount = Boolean(
    user?.providerData?.some((p) => p?.providerId === 'google.com')
  );
  const isPasswordAccount = Boolean(
    user?.providerData?.some((p) => p?.providerId === 'password')
  );

  const [displayName, setDisplayName] = useState(currentName);
  const [savingName, setSavingName] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    setDisplayName(user?.displayName || user?.email?.split('@')[0] || '');
  }, [user?.displayName, user?.email]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
    void syncNativeStatusBar(theme);
  }, [theme]);

  useEffect(() => {
    if (resetCooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setResetCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldown]);

  const trimmedName = displayName.trim();
  const hasNameChanged = trimmedName !== (user?.displayName || '').trim();

  const handleSaveName = async (event) => {
    event.preventDefault();
    if (trimmedName.length < 2) {
      toast.error('Display name must be at least 2 characters.');
      return;
    }
    setSavingName(true);
    try {
      await updateDisplayName(trimmedName);
      toast.success('Profile name updated.');
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSavingName(false);
    }
  };

  const handleSendReset = async () => {
    if (!user?.email || resetCooldown > 0 || sendingReset) return;
    setSendingReset(true);
    try {
      await resetPassword(user.email);
      setResetCooldown(60);
      toast.success('Password reset link sent to your email.');
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSendingReset(false);
    }
  };

  const handleSendVerification = async () => {
    if (sendingVerify) return;
    setSendingVerify(true);
    try {
      await resendVerificationEmail();
      toast.success('Verification email sent! Check your inbox.');
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSendingVerify(false);
    }
  };

  const handleClearCache = () => {
    clearAttachmentPreviewCache();
    toast.success('Local attachment preview cache cleared.');
  };

  const handleInstall = async () => {
    try {
      const result = await promptInstall();
      if (result?.outcome === 'accepted') {
        toast.success('NoteNest is being installed on your device!');
      }
    } catch {
      toast.error('Unable to open install prompt right now.');
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
      toast.success('Signed out safely.');
      navigate('/login', { replace: true });
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
      setSigningOut(false);
    }
  };

  return (
    <div className="settings-page">
      <header className="settings-header">
        <div className="settings-header-inner">
          <Link to="/" className="settings-back-btn">
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Back to Notes</span>
          </Link>
        </div>
      </header>

      <main className="settings-main">
        <div className="settings-intro">
          <h1>Settings</h1>
          <p>Manage your profile, appearance, security, and account preferences.</p>
        </div>

        {/* Profile Section */}
        <section className="settings-card" aria-labelledby="settings-profile-heading">
          <div className="settings-card-header">
            <div className="settings-section-icon" aria-hidden="true">
              <User size={18} />
            </div>
            <div>
              <h2 id="settings-profile-heading">Profile</h2>
              <p>Update how your name appears across NoteNest and shared notes.</p>
            </div>
          </div>

          <div className="settings-profile-summary">
            <div className="settings-avatar" aria-hidden="true">
              {initials}
            </div>
            <div className="settings-profile-meta">
              <p className="settings-profile-email">{user?.email}</p>
              <div className="settings-badges">
                {user?.emailVerified ? (
                  <span className="settings-badge is-success">
                    <CheckCircle2 size={13} aria-hidden="true" />
                    Email verified
                  </span>
                ) : (
                  <span className="settings-badge is-warning">
                    <Mail size={13} aria-hidden="true" />
                    Not verified
                  </span>
                )}
                <span className="settings-badge">
                  {isGoogleAccount ? 'Google Account' : 'Email & Password'}
                </span>
              </div>
            </div>
          </div>

          <form className="settings-form" onSubmit={handleSaveName}>
            <div className="settings-field">
              <label htmlFor="settings-display-name">Display Name</label>
              <div className="settings-input-row">
                <input
                  id="settings-display-name"
                  type="text"
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your full name"
                  disabled={savingName}
                />
                <button
                  type="submit"
                  className="btn btn-primary settings-save-btn"
                  disabled={savingName || !hasNameChanged || trimmedName.length < 2}
                >
                  {savingName ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      Saving...
                    </>
                  ) : (
                    'Save'
                  )}
                </button>
              </div>
            </div>
          </form>

          {!user?.emailVerified && (
            <div className="settings-inline-row">
              <div>
                <p className="settings-row-title">Verify your email address</p>
                <p className="settings-row-desc">
                  Confirm ownership of {user?.email} for stronger account recovery.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleSendVerification}
                disabled={sendingVerify}
              >
                {sendingVerify ? (
                  <>
                    <Loader2 size={15} className="spin" />
                    Sending...
                  </>
                ) : (
                  'Send Link'
                )}
              </button>
            </div>
          )}
        </section>

        {/* Appearance Section */}
        <section className="settings-card" aria-labelledby="settings-appearance-heading">
          <div className="settings-card-header">
            <div className="settings-section-icon" aria-hidden="true">
              {theme === 'dark' ? <Moon size={18} /> : <Sun size={18} />}
            </div>
            <div>
              <h2 id="settings-appearance-heading">Appearance</h2>
              <p>Choose your preferred theme across NoteNest.</p>
            </div>
          </div>

          <div className="settings-theme-grid" role="radiogroup" aria-label="Theme">
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'light'}
              className={`settings-theme-option ${theme === 'light' ? 'is-selected' : ''}`}
              onClick={() => setTheme('light')}
            >
              <span className="settings-theme-preview is-light" aria-hidden="true">
                <Sun size={18} />
              </span>
              <span className="settings-theme-label">
                <strong>Light</strong>
                <span>Clean, bright workspace</span>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={theme === 'dark'}
              className={`settings-theme-option ${theme === 'dark' ? 'is-selected' : ''}`}
              onClick={() => setTheme('dark')}
            >
              <span className="settings-theme-preview is-dark" aria-hidden="true">
                <Moon size={18} />
              </span>
              <span className="settings-theme-label">
                <strong>Dark</strong>
                <span>Easy on the eyes at night</span>
              </span>
            </button>
          </div>
        </section>

        {/* Security Section */}
        <section className="settings-card" aria-labelledby="settings-security-heading">
          <div className="settings-card-header">
            <div className="settings-section-icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </div>
            <div>
              <h2 id="settings-security-heading">Security</h2>
              <p>Keep your account and synced notes protected.</p>
            </div>
          </div>

          <div className="settings-inline-row">
            <div>
              <p className="settings-row-title">Password</p>
              <p className="settings-row-desc">
                {isPasswordAccount
                  ? 'Send a secure password reset link to your email address.'
                  : 'Your password is managed securely through your Google account.'}
              </p>
            </div>
            {isPasswordAccount && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleSendReset}
                disabled={sendingReset || resetCooldown > 0}
              >
                {sendingReset ? (
                  <>
                    <Loader2 size={15} className="spin" />
                    Sending...
                  </>
                ) : (
                  <>
                    <KeyRound size={15} />
                    {resetCooldown > 0 ? `Sent (${resetCooldown}s)` : 'Reset Password'}
                  </>
                )}
              </button>
            )}
          </div>
        </section>

        {/* App & Storage Section */}
        <section className="settings-card" aria-labelledby="settings-app-heading">
          <div className="settings-card-header">
            <div className="settings-section-icon" aria-hidden="true">
              <Trash2 size={18} />
            </div>
            <div>
              <h2 id="settings-app-heading">App &amp; Storage</h2>
              <p>Manage app installation and temporary cached previews on this device.</p>
            </div>
          </div>

          {canInstall && (
            <div className="settings-inline-row settings-row-bordered">
              <div>
                <p className="settings-row-title">Install NoteNest</p>
                <p className="settings-row-desc">
                  Add NoteNest to your home screen or desktop for faster access.
                </p>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleInstall}>
                <Download size={15} />
                Install App
              </button>
            </div>
          )}

          <div className="settings-inline-row">
            <div>
              <p className="settings-row-title">Preview Cache</p>
              <p className="settings-row-desc">
                Free up memory by clearing cached attachment previews on this browser.
              </p>
            </div>
            <button type="button" className="btn btn-secondary" onClick={handleClearCache}>
              Clear Cache
            </button>
          </div>
        </section>

        {/* Sign Out Section */}
        <section className="settings-card settings-card-danger" aria-labelledby="settings-session-heading">
          <div className="settings-inline-row">
            <div>
              <h2 id="settings-session-heading" className="settings-row-title">
                Sign out of NoteNest
              </h2>
              <p className="settings-row-desc">
                Clears your active session and cached previews on this device.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleLogout}
              disabled={signingOut}
            >
              {signingOut ? (
                <>
                  <Loader2 size={16} className="spin" />
                  Signing out...
                </>
              ) : (
                <>
                  <LogOut size={16} />
                  Sign Out
                </>
              )}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
