import { useEffect, useState } from 'react';
import { Download, Moon, NotebookPen, Sun } from 'lucide-react';
import { usePwaInstall } from '@notenest/shared/hooks/usePwaInstall';
import LegalModal from './LegalModal';

const THEME_STORAGE_KEY = 'notenest-theme';

export function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.96 11.96 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function AuthLayout({
  children,
  showInstallButton = false,
  legalModal,
  onOpenLegal,
  onCloseLegal,
}) {
  const { canInstall, promptInstall } = usePwaInstall();
  const [internalLegal, setInternalLegal] = useState(null);
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const activeLegal = legalModal !== undefined ? legalModal : internalLegal;
  const openLegal = onOpenLegal || setInternalLegal;
  const closeLegal = onCloseLegal || (() => setInternalLegal(null));

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures in restricted browsing modes.
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <div className="auth-card">
          <div className="auth-brand-row">
            <div className="auth-brand">
              <div className="auth-logo" aria-hidden="true">
                <NotebookPen size={22} />
              </div>
              <div className="auth-brand-text">
                <span className="auth-brand-name">NoteNest</span>
                <span className="auth-brand-tagline">Your Thoughts. Organized.</span>
              </div>
            </div>

            <button
              type="button"
              className="auth-theme-btn"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>

          {children}

          {showInstallButton && canInstall && (
            <button
              type="button"
              className="btn btn-secondary auth-install-btn"
              onClick={() => void promptInstall()}
            >
              <Download size={16} />
              Install NoteNest App
            </button>
          )}
        </div>

        <footer className="auth-meta-footer">
          <span>&copy; {new Date().getFullYear()} NoteNest</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="auth-meta-link"
            onClick={() => openLegal('terms')}
          >
            Terms
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="auth-meta-link"
            onClick={() => openLegal('privacy')}
          >
            Privacy
          </button>
        </footer>
      </div>

      <LegalModal type={activeLegal} onClose={closeLegal} />
    </div>
  );
}
