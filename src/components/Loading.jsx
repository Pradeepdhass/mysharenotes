import { Loader2 } from 'lucide-react';

export default function Loading({ fullScreen = false, message = 'Loading...', variant = 'spinner' }) {
  if (variant === 'skeletons') {
    return (
      <div className="notes-grid" aria-busy="true" aria-label="Loading notes">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="note-card skeleton-card">
            <div className="skeleton-row">
              <span className="skeleton-pill" />
              <span className="skeleton-icon" />
            </div>
            <div className="skeleton-line skeleton-title" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line skeleton-short" />
            <div className="skeleton-footer">
              <span className="skeleton-date" />
              <span className="skeleton-actions" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={fullScreen ? 'loading-fullscreen' : 'loading-inline'} role="status">
      <Loader2 size={28} className="spin loading-spinner" aria-hidden="true" />
      <p className="loading-text">{message}</p>
    </div>
  );
}
