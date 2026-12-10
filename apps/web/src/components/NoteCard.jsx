import { memo, useEffect, useState } from 'react';
import {
  Clock,
  CopyPlus,
  Edit3,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Pin,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  isImageAttachmentName,
  isPdfAttachmentName,
  isSafeHttpsUrl,
  loadNoteAttachmentCached,
  openNoteAttachment,
} from '@notenest/shared/services/noteService';

function formatTimestamp(timestamp) {
  if (!timestamp) return 'Just now';

  const date =
    typeof timestamp?.toDate === 'function'
      ? timestamp.toDate()
      : timestamp instanceof Date
        ? timestamp
        : new Date(timestamp);

  if (Number.isNaN(date.getTime())) return 'Just now';

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);

  if (diffMinutes < 1) return 'Just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

function NoteCard({
  note,
  onView,
  onEdit,
  onShare,
  onCopy,
  onDelete,
  onTogglePin,
}) {
  const [openingFile, setOpeningFile] = useState(false);
  const [photoUrl, setPhotoUrl] = useState(() =>
    note.attachmentUrl && isSafeHttpsUrl(note.attachmentUrl) && isImageAttachmentName(note.attachmentName)
      ? note.attachmentUrl
      : ''
  );
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoError, setPhotoError] = useState(false);

  const sharedCount = Array.isArray(note.sharedWith) ? note.sharedWith.length : 0;
  const ownerLabel = note.ownerName || note.ownerEmail || 'Friend';
  const hasBadges = Boolean(note.folderName) || note.isShared || sharedCount > 0;
  const hasAttachment = Boolean((note.attachmentUrl || note.attachmentId) && note.attachmentName);
  const isImage = hasAttachment && isImageAttachmentName(note.attachmentName);
  const isPdf = hasAttachment && isPdfAttachmentName(note.attachmentName);

  useEffect(() => {
    let cancelled = false;

    if (!isImage) {
      setPhotoUrl('');
      setPhotoLoading(false);
      setPhotoError(false);
      return undefined;
    }

    if (note.attachmentUrl && isSafeHttpsUrl(note.attachmentUrl)) {
      setPhotoUrl(note.attachmentUrl);
      setPhotoLoading(false);
      setPhotoError(false);
      return undefined;
    }

    if (!note.attachmentId) {
      setPhotoUrl('');
      setPhotoLoading(false);
      setPhotoError(false);
      return undefined;
    }

    setPhotoLoading(true);
    setPhotoError(false);

    loadNoteAttachmentCached(note)
      .then((loaded) => {
        if (cancelled) return;
        if (loaded?.url) {
          setPhotoUrl(loaded.url);
        } else {
          setPhotoError(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPhotoError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPhotoLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isImage, note]);

  const handleCardKeyDown = (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
      event.preventDefault();
      onView(note);
    }
  };

  const handleOpenFile = async (event) => {
    event.stopPropagation();
    if (openingFile) return;
    setOpeningFile(true);
    try {
      await openNoteAttachment(note);
    } catch (err) {
      toast.error(err?.message || 'Unable to open attachment.');
    } finally {
      setOpeningFile(false);
    }
  };

  return (
    <article
      className={`note-card ${note.pinned && !note.isShared ? 'is-pinned' : ''} ${
        note.isShared ? 'is-shared-note' : ''
      }`}
      onClick={() => onView(note)}
      onKeyDown={handleCardKeyDown}
      tabIndex={0}
      aria-label={`View note ${note.title}`}
    >
      {(hasBadges || !note.isShared) && (
        <div className="note-card-top">
          <div className="note-card-badges">
            {note.folderName && (
              <span className="folder-pill-badge" title={`Folder: ${note.folderName}`}>
                <Folder size={11} aria-hidden="true" />
                <span>{note.folderName}</span>
              </span>
            )}

            {note.isShared ? (
              <span className="shared-badge" title={`Shared by ${ownerLabel}`}>
                <Users size={12} aria-hidden="true" />
                <span>{ownerLabel}</span>
              </span>
            ) : sharedCount > 0 ? (
              <span
                className="shared-badge"
                title={`Shared with ${sharedCount} ${sharedCount === 1 ? 'friend' : 'friends'}`}
              >
                <Users size={12} aria-hidden="true" />
                <span>{sharedCount}</span>
              </span>
            ) : null}
          </div>

          {!note.isShared && (
            <button
              type="button"
              className={`icon-btn pin-btn ${note.pinned ? 'is-active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin(note);
              }}
              aria-label={note.pinned ? `Unpin ${note.title}` : `Pin ${note.title}`}
              title={note.pinned ? 'Unpin note' : 'Pin note'}
            >
              <Pin size={15} />
            </button>
          )}
        </div>
      )}

      {isImage && (
        <div className="note-card-photo-wrap">
          {photoLoading ? (
            <div className="note-card-photo-loading">
              <Loader2 size={20} className="spin" aria-hidden="true" />
              <span>Loading photo...</span>
            </div>
          ) : photoUrl && !photoError ? (
            <img
              src={photoUrl}
              alt={note.attachmentName || note.title}
              className="note-card-photo"
              loading="lazy"
              onError={() => {
                setPhotoError(true);
              }}
            />
          ) : (
            <div className="note-card-photo-fallback">
              <ImageIcon size={20} aria-hidden="true" />
              <span>{note.attachmentName}</span>
            </div>
          )}
          <span className="note-card-media-badge">
            <ImageIcon size={11} aria-hidden="true" />
            Photo
          </span>
        </div>
      )}

      <h3 className="note-card-title">{note.title}</h3>

      {note.content && (
        <p className="note-card-content">{note.content}</p>
      )}

      {hasAttachment && !isImage && (
        <button
          type="button"
          className={`note-attachment-pill ${isPdf ? 'is-pdf-pill' : ''}`}
          onClick={handleOpenFile}
          disabled={openingFile}
          title={`Open ${note.attachmentName}`}
        >
          {openingFile ? (
            <Loader2 size={13} className="spin" aria-hidden="true" />
          ) : isPdf ? (
            <FileText size={13} aria-hidden="true" />
          ) : (
            <Paperclip size={13} aria-hidden="true" />
          )}
          <span>{openingFile ? 'Opening...' : note.attachmentName}</span>
        </button>
      )}

      <div className="note-card-footer">
        <span className="note-card-date">
          <Clock size={13} aria-hidden="true" />
          {formatTimestamp(note.updatedAt || note.createdAt)}
        </span>

        {note.isShared ? (
          <div className="note-card-actions">
            <button
              type="button"
              className="icon-btn note-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onCopy(note);
              }}
              aria-label={`Copy ${note.title} to my notes`}
              title="Save a copy"
            >
              <CopyPlus size={15} />
            </button>
          </div>
        ) : (
          <div className="note-card-actions">
            <button
              type="button"
              className="icon-btn note-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onShare(note);
              }}
              aria-label={`Share ${note.title} with friends`}
              title="Share with friends"
            >
              <UserPlus size={15} />
            </button>

            <button
              type="button"
              className="icon-btn note-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(note);
              }}
              aria-label={`Edit ${note.title}`}
              title="Edit note"
            >
              <Edit3 size={15} />
            </button>

            <button
              type="button"
              className="icon-btn note-action-btn note-delete-btn"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(note);
              }}
              aria-label={`Delete ${note.title}`}
              title="Delete note"
            >
              <Trash2 size={15} />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export default memo(NoteCard);
