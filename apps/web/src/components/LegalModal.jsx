import { useEffect } from 'react';
import { FileText, Shield, X } from 'lucide-react';

const LEGAL_CONTENT = {
  terms: {
    title: 'Terms of Service',
    icon: FileText,
    updated: 'Last updated: December 2026',
    sections: [
      {
        heading: '1. Using NoteNest',
        body: 'NoteNest provides a cloud-synced workspace for creating, organizing, and sharing personal, work, and study notes. You agree to use the service lawfully and keep your account credentials confidential.',
      },
      {
        heading: '2. Your Content',
        body: 'You retain full ownership of all notes, folders, and attachments you upload. By sharing a note with another user by email, you grant those recipients access to view the shared item.',
      },
      {
        heading: '3. Account Security',
        body: 'Choose a strong, unique password and verify your email address. If you suspect unauthorized access, reset your password immediately from the sign-in screen.',
      },
      {
        heading: '4. Service Availability',
        body: 'We aim for reliable uptime and offline-friendly caching, but recommend keeping personal backups of critical files. NoteNest may update features to improve security and performance.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    icon: Shield,
    updated: 'Last updated: December 2026',
    sections: [
      {
        heading: '1. Information We Collect',
        body: 'When you create an account, we store your name, email address, and profile metadata to power authentication, syncing, and friend sharing across devices.',
      },
      {
        heading: '2. How Your Data Is Protected',
        body: 'Authentication is handled by Firebase Authentication. Notes, folders, and attachments are stored in Cloud Firestore with strict access rules so only you and people you explicitly share with can read them.',
      },
      {
        heading: '3. Local Caching & Cookies',
        body: 'NoteNest uses local storage for your theme preference, optional offline caching, and keeping you signed in when you select "Remember me".',
      },
      {
        heading: '4. Data Control',
        body: 'You can delete your notes, folders, and attachments directly inside the dashboard at any time. Signing out clears your cached session preview data on the device.',
      },
    ],
  },
};

export default function LegalModal({ type, onClose }) {
  useEffect(() => {
    if (!type) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [type, onClose]);

  if (!type || !LEGAL_CONTENT[type]) return null;

  const { title, icon: Icon, updated, sections } = LEGAL_CONTENT[type];

  return (
    <div
      className="auth-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="auth-modal">
        <div className="auth-modal-header">
          <div className="auth-modal-title-wrap">
            <span className="auth-modal-icon" aria-hidden="true">
              <Icon size={18} />
            </span>
            <div>
              <h3 id="legal-modal-title">{title}</h3>
              <p className="auth-modal-updated">{updated}</p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={`Close ${title}`}
          >
            <X size={18} />
          </button>
        </div>

        <div className="auth-modal-body">
          {sections.map((section) => (
            <section key={section.heading} className="auth-modal-section">
              <h4>{section.heading}</h4>
              <p>{section.body}</p>
            </section>
          ))}
        </div>

        <div className="auth-modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
