import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  CopyPlus,
  Download,
  ExternalLink,
  Folder,
  FolderPlus,
  Loader2,
  Paperclip,
  Pin,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_SHARED_MEMBERS,
  deriveTitleFromFilename,
  loadNoteAttachment,
  normalizeSharedEmails,
  openNoteAttachment,
} from '../services/noteService';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatFullDate(timestamp) {
  if (!timestamp) return 'Just now';
  const date =
    typeof timestamp?.toDate === 'function'
      ? timestamp.toDate()
      : timestamp instanceof Date
        ? timestamp
        : new Date(timestamp);

  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function buildFolderOptions(folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const result = [];

  const getPathLabel = (folder) => {
    const parts = [folder.name];
    let current = folder;
    const seen = new Set([folder.id]);
    while (current.parentId && byId.has(current.parentId) && !seen.has(current.parentId)) {
      current = byId.get(current.parentId);
      seen.add(current.id);
      parts.unshift(current.name);
    }
    return parts.join(' / ');
  };

  for (const folder of folders) {
    result.push({ id: folder.id, label: getPathLabel(folder), name: folder.name });
  }
  return result.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

export default function NoteModal({
  isOpen,
  mode = 'create',
  note,
  defaultFolderId = '',
  folders = [],
  currentUserEmail = '',
  focusShareSection = false,
  onClose,
  onSave,
  onCreateFolder,
  onCopyToMyNotes,
}) {
  const isViewMode = mode === 'view' && Boolean(note);
  const isEditing = mode === 'edit' && Boolean(note);
  const isSharedReadOnly = Boolean(note?.isShared);

  const titleInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const memberInputRef = useRef(null);

  const [title, setTitle] = useState('');
  const [folderId, setFolderId] = useState('');
  const [creatingFolderInline, setCreatingFolderInline] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderSaving, setFolderSaving] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [sharedWith, setSharedWith] = useState([]);
  const [memberEmailInput, setMemberEmailInput] = useState('');
  const [memberError, setMemberError] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [attachmentFiles, setAttachmentFiles] = useState([]);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [openingFile, setOpeningFile] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [fileError, setFileError] = useState('');
  const [titleError, setTitleError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    if (note) {
      setTitle(note.title || '');
      setFolderId(note.folderId || '');
      setPinned(Boolean(note.pinned));
      setSharedWith(normalizeSharedEmails(note.sharedWith));
    } else {
      setTitle('');
      setFolderId(defaultFolderId || '');
      setPinned(false);
      setSharedWith([]);
    }
    setCreatingFolderInline(false);
    setNewFolderName('');
    setFolderSaving(false);
    setMemberEmailInput('');
    setMemberError('');
    setAttachmentFile(null);
    setAttachmentFiles([]);
    setRemoveAttachment(false);
    setIsDraggingFile(false);
    setOpeningFile(false);
    setFileError('');
    setTitleError('');
    setSubmitError('');
    setSaving(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    if (mode === 'view') return undefined;

    const timer = setTimeout(() => {
      if (focusShareSection && !note?.isShared) {
        memberInputRef.current?.focus();
      } else if (!note?.isShared) {
        titleInputRef.current?.focus();
      }
    }, 30);

    return () => clearTimeout(timer);
  }, [isOpen, mode, note, defaultFolderId, focusShareSection]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !saving) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [isOpen, saving, onClose]);

  useEffect(() => {
    if (!isOpen || mode !== 'view' || !note || (!note.attachmentUrl && !note.attachmentId)) {
      setPreviewAttachment(null);
      setPreviewLoading(false);
      setPreviewError('');
      return undefined;
    }

    let cancelled = false;
    let revokeFn = null;
    setPreviewLoading(true);
    setPreviewError('');

    loadNoteAttachment(note)
      .then((loaded) => {
        if (cancelled) {
          loaded?.revoke?.();
          return;
        }
        if (loaded) {
          revokeFn = loaded.revoke;
          setPreviewAttachment(loaded);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(err?.message || 'Unable to load attachment preview.');
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
      if (revokeFn) revokeFn();
    };
  }, [isOpen, mode, note]);

  if (!isOpen) return null;

  const hasExistingAttachment =
    !removeAttachment && Boolean(note?.attachmentName && (note?.attachmentUrl || note?.attachmentId));
  const existingAttachmentName = hasExistingAttachment ? note.attachmentName : null;
  const normalizedOwnEmail = (currentUserEmail || '').trim().toLowerCase();

  const validateAndPickFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const valid = [];
    const oversized = [];
    for (const file of incoming) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        oversized.push(file.name);
      } else {
        valid.push(file);
      }
    }

    if (oversized.length > 0) {
      setFileError(`Skipped ${oversized.length} file(s) over 3 MB: ${oversized.join(', ')}`);
    } else {
      setFileError('');
    }

    if (valid.length === 0) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (isEditing) {
      const picked = valid[0];
      setAttachmentFile(picked);
      setAttachmentFiles([picked]);
      setRemoveAttachment(false);
      return;
    }

    setAttachmentFiles((prev) => {
      const existingKeys = new Set(prev.map((f) => f.name.trim().toLowerCase()));
      const existingTitles = new Set(
        prev.map((f) => deriveTitleFromFilename(f.name).toLowerCase())
      );
      const next = [...prev];
      let skippedLocal = 0;

      for (const file of valid) {
        const nameKey = file.name.trim().toLowerCase();
        const titleKey = deriveTitleFromFilename(file.name).toLowerCase();
        if (existingKeys.has(nameKey) || existingTitles.has(titleKey)) {
          skippedLocal += 1;
          continue;
        }
        existingKeys.add(nameKey);
        existingTitles.add(titleKey);
        next.push(file);
      }

      if (skippedLocal > 0) {
        toast.success(`Removed ${skippedLocal} duplicate file${skippedLocal === 1 ? '' : 's'} from selection.`);
      }
      if (next.length === 1 && !title.trim()) {
        setTitle(deriveTitleFromFilename(next[0].name));
        setTitleError('');
      }
      return next;
    });
    setAttachmentFile(valid[0]);
    setRemoveAttachment(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleRemovePickedFile = (indexToRemove) => {
    setAttachmentFiles((prev) => {
      const next = prev.filter((_, idx) => idx !== indexToRemove);
      setAttachmentFile(next[0] || null);
      return next;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenExistingAttachment = async () => {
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

  const handleAddMember = () => {
    const candidate = memberEmailInput.trim().toLowerCase();
    if (!candidate) {
      setMemberError("Enter a friend's email address.");
      return;
    }
    if (!EMAIL_PATTERN.test(candidate)) {
      setMemberError('Please enter a valid email address.');
      return;
    }
    if (normalizedOwnEmail && candidate === normalizedOwnEmail) {
      setMemberError('You already own this note.');
      return;
    }
    if (sharedWith.includes(candidate)) {
      setMemberError('This friend is already added.');
      return;
    }
    if (sharedWith.length >= MAX_SHARED_MEMBERS) {
      setMemberError(`You can share with up to ${MAX_SHARED_MEMBERS} friends.`);
      return;
    }

    setSharedWith((prev) => [...prev, candidate]);
    setMemberEmailInput('');
    setMemberError('');
  };

  const handleRemoveMember = (emailToRemove) => {
    setSharedWith((prev) => prev.filter((email) => email !== emailToRemove));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const isMultiUpload = !isEditing && attachmentFiles.length > 1;
    const trimmedTitle = title.trim();

    if (!isMultiUpload && !trimmedTitle) {
      setTitleError('Please enter a note title.');
      titleInputRef.current?.focus();
      return;
    }

    if (trimmedTitle.length > 200) {
      setTitleError('Note title must be 200 characters or fewer.');
      titleInputRef.current?.focus();
      return;
    }

    let finalMembers = sharedWith;
    const pendingEmail = memberEmailInput.trim().toLowerCase();
    if (pendingEmail) {
      if (!EMAIL_PATTERN.test(pendingEmail)) {
        setMemberError('Please enter a valid email address or clear the member input.');
        memberInputRef.current?.focus();
        return;
      }
      if (normalizedOwnEmail && pendingEmail === normalizedOwnEmail) {
        setMemberError('You already own this note.');
        memberInputRef.current?.focus();
        return;
      }
      if (!sharedWith.includes(pendingEmail)) {
        finalMembers = [...sharedWith, pendingEmail].slice(0, MAX_SHARED_MEMBERS);
      }
    }

    const selectedFolder = ownFolders.find((f) => f.id === folderId) || null;

    setSaving(true);
    setSubmitError('');
    try {
      await onSave({
        title: trimmedTitle,
        content: note?.content || '',
        category: 'Study',
        folderId: selectedFolder ? selectedFolder.id : '',
        folderName: selectedFolder ? selectedFolder.name : '',
        pinned,
        sharedWith: finalMembers,
        attachmentFile: isEditing ? attachmentFile : attachmentFiles[0] || null,
        attachmentFiles: isEditing ? [] : attachmentFiles,
        removeAttachment,
        previousAttachmentPath: note?.attachmentPath || null,
        previousAttachmentId: note?.attachmentId || null,
      });
    } catch (err) {
      setSubmitError(err?.message || 'Unable to save note. Please try again.');
      setSaving(false);
    }
  };

  const handleQuickCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      toast.error('Enter a folder name.');
      return;
    }
    setFolderSaving(true);
    try {
      const parentId = folderId || '';
      const created = await onCreateFolder?.(trimmed, parentId);
      if (created?.id) {
        setFolderId(created.id);
      }
      setNewFolderName('');
      setCreatingFolderInline(false);
      toast.success(
        parentFolderName
          ? `Subfolder "${trimmed}" created inside ${parentFolderName}.`
          : `Folder "${trimmed}" created.`
      );
    } catch (err) {
      toast.error(err?.message || 'Could not create folder.');
    } finally {
      setFolderSaving(false);
    }
  };

  const ownFolders = folders.filter((f) => !f.isShared);
  const folderOptions = buildFolderOptions(ownFolders);
  const selectedParentFolder = ownFolders.find((f) => f.id === folderId) || null;
  const parentFolderName = selectedParentFolder?.name || '';

  if (isViewMode || isSharedReadOnly) {
    const ownerLabel = note.ownerName || note.ownerEmail || 'a friend';
    const hasAttachment = Boolean((note.attachmentUrl || note.attachmentId) && note.attachmentName);
    const isPdfAttachment = previewAttachment?.previewKind === 'pdf';
    const isImageAttachment = previewAttachment?.previewKind === 'image';

    return (
      <div
        className="modal-overlay modal-overlay-fullscreen"
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-modal-title"
      >
        <div className="fullscreen-view-shell">
          <header className="fullscreen-topbar">
            <div className="fullscreen-topbar-left">
              <button
                type="button"
                className="btn btn-secondary fullscreen-back-btn"
                onClick={onClose}
              >
                <ArrowLeft size={16} />
                Back
              </button>

              <h1 id="note-modal-title" className="fullscreen-topbar-title" title={note.title}>
                {note.title}
              </h1>

              {note.folderName && (
                <span className="folder-pill-badge">
                  <Folder size={12} aria-hidden="true" />
                  <span>{note.folderName}</span>
                </span>
              )}

              {isSharedReadOnly && (
                <span className="shared-badge shared-badge-primary">
                  <Users size={12} aria-hidden="true" />
                  By {ownerLabel}
                </span>
              )}
            </div>

            <div className="fullscreen-topbar-actions">
              {hasAttachment && previewAttachment?.url && (
                <a
                  href={previewAttachment.url}
                  download={note.attachmentName}
                  className="btn btn-secondary fullscreen-att-btn"
                  title={`Download ${note.attachmentName}`}
                >
                  <Download size={15} />
                  <span className="btn-label-desktop">Download</span>
                </a>
              )}
              {hasAttachment && (
                <button
                  type="button"
                  className="btn btn-secondary fullscreen-att-btn"
                  onClick={handleOpenExistingAttachment}
                  disabled={openingFile}
                  title="Open in new browser tab"
                >
                  {openingFile ? <Loader2 size={15} className="spin" /> : <ExternalLink size={15} />}
                  <span className="btn-label-desktop">Open Tab</span>
                </button>
              )}

              {isSharedReadOnly && (
                <button
                  type="button"
                  className="btn btn-primary fullscreen-att-btn"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      await onCopyToMyNotes(note);
                      onClose();
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  {saving ? (
                    <>
                      <Loader2 size={15} className="spin" />
                      Copying...
                    </>
                  ) : (
                    <>
                      <CopyPlus size={15} />
                      Save Copy
                    </>
                  )}
                </button>
              )}
            </div>
          </header>

          <div className={`fullscreen-workspace ${hasAttachment ? 'has-attachment' : 'text-only'}`}>
            {hasAttachment ? (
              <div className="fullscreen-preview-pane">
                {previewLoading ? (
                  <div className="fullscreen-preview-loading">
                    <Loader2 size={26} className="spin" />
                    <span>Loading {note.attachmentName}...</span>
                  </div>
                ) : previewError ? (
                  <div className="dashboard-error" role="alert">
                    <span>{previewError}</span>
                  </div>
                ) : previewAttachment?.url && isPdfAttachment ? (
                  <iframe
                    title={note.attachmentName}
                    src={previewAttachment.url}
                    referrerPolicy="no-referrer"
                    className="fullscreen-pdf-frame"
                  />
                ) : previewAttachment?.url && isImageAttachment ? (
                  <div className="fullscreen-image-wrap">
                    <img
                      src={previewAttachment.url}
                      alt={note.attachmentName}
                      className="fullscreen-image-preview"
                    />
                  </div>
                ) : (
                  <div className="fullscreen-file-fallback">
                    <Paperclip size={28} />
                    <h3>{note.attachmentName}</h3>
                    <p>Preview isn&apos;t available for this file type. Open or download to view.</p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleOpenExistingAttachment}
                    >
                      <ExternalLink size={16} />
                      Open File
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="fullscreen-details-pane">
                <div className="fullscreen-detail-card">
                  <p className="fullscreen-detail-row" style={{ marginTop: 0 }}>
                    <Clock size={14} aria-hidden="true" />
                    <span>Updated {formatFullDate(note.updatedAt || note.createdAt)}</span>
                  </p>
                  {note.content ? (
                    <div className="fullscreen-note-text" style={{ marginTop: 14 }}>
                      {note.content}
                    </div>
                  ) : (
                    <p className="share-hint" style={{ marginTop: 12 }}>
                      No file or text attached to this note yet.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div className="modal-card modal-card-clean" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header modal-header-compact">
          <h2 id="note-modal-title">{isEditing ? 'Edit Study Note' : 'New Study Note'}</h2>

          <div className="modal-header-actions">
            <button
              type="button"
              className={`icon-btn pin-btn ${pinned ? 'is-active' : ''}`}
              onClick={() => setPinned((prev) => !prev)}
              aria-pressed={pinned}
              aria-label={pinned ? 'Unpin note' : 'Pin note'}
              title={pinned ? 'Pinned to top' : 'Pin note'}
            >
              <Pin size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              disabled={saving}
              aria-label="Close modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <form className="modal-form" onSubmit={handleSubmit} noValidate>
          <div className="modal-body-scroll">
            {!isEditing && attachmentFiles.length > 1 ? (
              <div className="form-group">
                <label>Note Titles</label>
                <p className="share-hint">
                  Each of the {attachmentFiles.length} files will be saved as its own note named
                  automatically from its PDF/file name.
                </p>
              </div>
            ) : (
              <div className="form-group">
                <label htmlFor="note-title-input">Title</label>
                <input
                  ref={titleInputRef}
                  id="note-title-input"
                  type="text"
                  className={`modal-input ${titleError ? 'has-error' : ''}`}
                  placeholder="e.g., Cubes & Dice Practice (or auto-filled from PDF)"
                  maxLength={200}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (titleError) setTitleError('');
                  }}
                />
                {titleError && <p className="field-error">{titleError}</p>}
              </div>
            )}

            <div className="form-group">
              <label htmlFor="note-folder-select">
                {creatingFolderInline && parentFolderName
                  ? `New Subfolder inside ${parentFolderName}`
                  : 'Folder'}
              </label>
              {creatingFolderInline ? (
                <div className="share-input-row">
                  <input
                    type="text"
                    className="modal-input"
                    placeholder={
                      parentFolderName
                        ? `Subfolder inside ${parentFolderName}`
                        : 'e.g., Aptitude, DSA'
                    }
                    maxLength={60}
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickCreateFolder();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary share-add-btn"
                    onClick={handleQuickCreateFolder}
                    disabled={folderSaving}
                  >
                    {folderSaving ? <Loader2 size={15} className="spin" /> : 'Save'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary share-add-btn"
                    onClick={() => {
                      setCreatingFolderInline(false);
                      setNewFolderName('');
                    }}
                    disabled={folderSaving}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="share-input-row">
                  <select
                    id="note-folder-select"
                    className="modal-select"
                    value={folderId}
                    onChange={(e) => setFolderId(e.target.value)}
                  >
                    <option value="">No folder</option>
                    {folderOptions.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary share-add-btn"
                    onClick={() => setCreatingFolderInline(true)}
                    title={
                      parentFolderName
                        ? `Create subfolder inside ${parentFolderName}`
                        : 'Create new folder'
                    }
                  >
                    <FolderPlus size={16} />
                    New
                  </button>
                </div>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="note-member-input">Share with Friends</label>
              <div className="share-input-row">
                <input
                  ref={memberInputRef}
                  id="note-member-input"
                  type="email"
                  className={`modal-input ${memberError ? 'has-error' : ''}`}
                  placeholder="Friend's email address"
                  value={memberEmailInput}
                  onChange={(e) => {
                    setMemberEmailInput(e.target.value);
                    if (memberError) setMemberError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddMember();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-secondary share-add-btn"
                  onClick={handleAddMember}
                  disabled={saving}
                >
                  <UserPlus size={16} />
                  Add
                </button>
              </div>
              {memberError && <p className="field-error">{memberError}</p>}

              {sharedWith.length > 0 && (
                <div className="member-chips" style={{ marginTop: 8 }}>
                  {sharedWith.map((email) => (
                    <span key={email} className="member-chip">
                      <span>{email}</span>
                      <button
                        type="button"
                        className="member-remove-btn"
                        onClick={() => handleRemoveMember(email)}
                        aria-label={`Remove ${email}`}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="note-attachment-input">
                {isEditing ? 'File / PDF (max 3 MB)' : 'Files / PDFs (Select multiple, max 3 MB each)'}
              </label>
              <input
                ref={fileInputRef}
                id="note-attachment-input"
                type="file"
                multiple={!isEditing}
                className="sr-only"
                onChange={(e) => validateAndPickFiles(e.target.files)}
              />

              {attachmentFiles.length > 0 ? (
                <div className="multi-attachment-list">
                  {attachmentFiles.map((file, index) => (
                    <div key={`${file.name}-${file.size}`} className="attachment-selected-row">
                      <span className="attachment-selected-left">
                        <Paperclip size={15} />
                        <span className="attachment-name" title={file.name}>
                          {file.name}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="icon-btn attachment-remove-btn"
                        onClick={() => handleRemovePickedFile(index)}
                        disabled={saving}
                        aria-label={`Remove ${file.name}`}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                  {!isEditing && (
                    <button
                      type="button"
                      className="btn btn-secondary attachment-pick-btn"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={saving}
                    >
                      <UploadCloud size={15} />
                      Add More Files
                    </button>
                  )}
                </div>
              ) : existingAttachmentName ? (
                <div className="attachment-selected-row">
                  <button
                    type="button"
                    className="attachment-link attachment-link-btn"
                    onClick={handleOpenExistingAttachment}
                    disabled={openingFile}
                    title={existingAttachmentName}
                  >
                    {openingFile ? <Loader2 size={15} className="spin" /> : <Paperclip size={15} />}
                    <span className="attachment-name">{existingAttachmentName}</span>
                    <ExternalLink size={13} />
                  </button>
                  <div className="attachment-selected-actions">
                    <button
                      type="button"
                      className="btn btn-ghost attachment-change-btn"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={saving}
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      className="icon-btn attachment-remove-btn"
                      onClick={() => setRemoveAttachment(true)}
                      aria-label="Remove attached file"
                      title="Remove attachment"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  className={`upload-dropzone ${isDraggingFile ? 'is-dragging' : ''}`}
                  onClick={() => !saving && fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && !saving) {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    if (!saving) validateAndPickFiles(e.dataTransfer.files);
                  }}
                >
                  <UploadCloud size={20} aria-hidden="true" />
                  <span>
                    {isEditing
                      ? 'Click or drop a PDF, image, or doc here'
                      : 'Click or drop multiple PDFs — auto-named from file names'}
                  </span>
                </div>
              )}
              {fileError && <p className="field-error">{fileError}</p>}
            </div>

            {submitError && (
              <div className="dashboard-error" role="alert" style={{ marginBottom: 0 }}>
                <span>{submitError}</span>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 size={17} className="spin" />
                  Saving...
                </>
              ) : isEditing ? (
                'Save Changes'
              ) : attachmentFiles.length > 1 ? (
                `Save ${attachmentFiles.length} Notes`
              ) : (
                'Save Note'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
