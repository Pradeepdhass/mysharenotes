import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  ChevronRight,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  Plus,
  Smartphone,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import NoteCard from '../components/NoteCard';
import NoteModal from '../components/NoteModal';
import ShareFriendsPicker from '../components/ShareFriendsPicker';
import EmptyState from '../components/EmptyState';
import Loading from '../components/Loading';
import { useAuth } from '../context/AuthContext';
import { useNotes } from '@notenest/shared/hooks/useNotes';
import { useFolders } from '@notenest/shared/hooks/useFolders';
import { usePwaInstall } from '@notenest/shared/hooks/usePwaInstall';
import { useUserConnections } from '@notenest/shared/hooks/useUserConnections';
import { runWithConcurrency } from '@notenest/shared/services/concurrency';
import {
  registerNativeBackHandler,
  syncNativeStatusBar,
} from '@notenest/shared/services/capacitorConnector';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_IMAGE_INPUT_BYTES,
  MAX_SHARED_MEMBERS,
  deduplicateUploadFiles,
  deriveTitleFromFilename,
  findDuplicateNotesInFolder,
  formatFileSize,
  isImageAttachmentName,
  isImageFile,
  normalizeSharedEmails,
} from '@notenest/shared/services/noteService';

const THEME_STORAGE_KEY = 'notenest-theme';
const SIDEBAR_STORAGE_KEY = 'notenest-sidebar-open';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getMillis(timestamp) {
  if (!timestamp) return Date.now();
  if (typeof timestamp?.toMillis === 'function') return timestamp.toMillis();
  if (typeof timestamp?.toDate === 'function') return timestamp.toDate().getTime();
  const parsed = new Date(timestamp).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function getFolderInitials(name = '') {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || 'ST';
}

export default function Dashboard() {
  const { user, logout } = useAuth();
  const { notes, loading, error, addNote, editNote, togglePin, removeNote } = useNotes(
    user?.uid,
    user?.email || '',
    user?.displayName || ''
  );
  const { folders, addFolder, editFolder, removeFolder } = useFolders(
    user?.uid,
    user?.email || '',
    user?.displayName || ''
  );
  const { suggestedFriends, searchDirectory, rememberFriends } = useUserConnections(user, notes, folders);
  const {
    canInstall: canInstallApp,
    dismissed: installBannerDismissed,
    promptInstall,
    dismissInstall,
  } = usePwaInstall();

  const handleInstallApp = useCallback(async () => {
    try {
      const result = await promptInstall();
      if (result?.outcome === 'accepted') {
        toast.success('NoteNest is being installed on your device!');
      }
    } catch {
      toast.error('Unable to open install prompt right now.');
    }
  }, [promptInstall]);

  const [activeFilter, setActiveFilter] = useState('Folders');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) return false;
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) !== 'false';
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [editingNote, setEditingNote] = useState(null);
  const [focusShareSection, setFocusShareSection] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState(null);
  const [folderParentId, setFolderParentId] = useState('');
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderSharedWith, setFolderSharedWith] = useState([]);
  const [folderMemberInput, setFolderMemberInput] = useState('');
  const [folderMemberError, setFolderMemberError] = useState('');
  const [folderError, setFolderError] = useState('');
  const [folderSaving, setFolderSaving] = useState(false);
  const folderInputRef = useRef(null);

  const [folderDeleteTarget, setFolderDeleteTarget] = useState(null);
  const [deletingFolder, setDeletingFolder] = useState(false);

  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0, chunkPercent: 0, label: '' });
  const [folderDragging, setFolderDragging] = useState(false);
  const [cleaningDuplicates, setCleaningDuplicates] = useState(false);
  const bulkInputRef = useRef(null);
  const imageUploadRef = useRef(null);

  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    void syncNativeStatusBar(theme);
  }, [theme]);

  useEffect(() => {
    if (!deleteTarget) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !deleting) {
        setDeleteTarget(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [deleteTarget, deleting]);

  useEffect(() => {
    if (!folderDeleteTarget) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !deletingFolder) {
        setFolderDeleteTarget(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [folderDeleteTarget, deletingFolder]);

  useEffect(() => {
    if (!folderModalOpen) return undefined;
    const timer = setTimeout(() => folderInputRef.current?.focus(), 30);
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !folderSaving) {
        setFolderModalOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [folderModalOpen, folderSaving]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth > 1024) {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarOpen));
    }
  }, [sidebarOpen]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleLogout = async () => {
    try {
      await logout();
      toast.success('Signed out securely.');
    } catch {
      toast.error('Could not sign out. Please try again.');
    }
  };

  const ownFolders = useMemo(() => folders.filter((f) => !f.isShared), [folders]);
  const sharedFolders = useMemo(() => folders.filter((f) => f.isShared), [folders]);
  const foldersById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const ownFoldersById = useMemo(() => new Map(ownFolders.map((f) => [f.id, f])), [ownFolders]);
  const sharedFoldersById = useMemo(
    () => new Map(sharedFolders.map((f) => [f.id, f])),
    [sharedFolders]
  );

  const rootFolders = useMemo(
    () => ownFolders.filter((f) => !f.parentId || !ownFoldersById.has(f.parentId)),
    [ownFolders, ownFoldersById]
  );

  const sharedRootFolders = useMemo(
    () => sharedFolders.filter((f) => !f.parentId || !sharedFoldersById.has(f.parentId)),
    [sharedFolders, sharedFoldersById]
  );

  const activeFolderId = activeFilter.startsWith('folder:')
    ? activeFilter.slice('folder:'.length)
    : '';
  const activeFolder = activeFolderId ? foldersById.get(activeFolderId) || null : null;

  const activeFolderTrail = useMemo(() => {
    if (!activeFolder) return [];
    const trail = [];
    let current = activeFolder;
    const seen = new Set();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      trail.unshift(current);
      current = current.parentId ? foldersById.get(current.parentId) || null : null;
    }
    return trail;
  }, [activeFolder, foldersById]);

  const activeChildFolders = useMemo(() => {
    if (!activeFolderId) return [];
    return folders.filter(
      (f) => f.parentId === activeFolderId && Boolean(f.isShared) === Boolean(activeFolder?.isShared)
    );
  }, [folders, activeFolderId, activeFolder?.isShared]);

  const imageNotes = useMemo(() => {
    return notes
      .filter(
        (note) =>
          Boolean(note.attachmentUrl || note.attachmentId) &&
          isImageAttachmentName(note.attachmentName)
      )
      .sort((a, b) => {
        const aPinned = Boolean(a.pinned) && !a.isShared;
        const bPinned = Boolean(b.pinned) && !b.isShared;
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
        return getMillis(b.updatedAt || b.createdAt) - getMillis(a.updatedAt || a.createdAt);
      });
  }, [notes]);

  const unfiledNotes = useMemo(() => {
    return notes
      .filter((note) => {
        if (note.isShared) return false;
        const hasValidFolder = Boolean(note.folderId && ownFoldersById.has(note.folderId));
        if (hasValidFolder) return false;
        const isImg =
          Boolean(note.attachmentUrl || note.attachmentId) &&
          isImageAttachmentName(note.attachmentName);
        return !isImg;
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return getMillis(b.updatedAt || b.createdAt) - getMillis(a.updatedAt || a.createdAt);
      });
  }, [notes, ownFoldersById]);

  const { counts, folderCounts, childCountByFolderId } = useMemo(() => {
    const perFolder = {};
    const childCounts = {};
    let pinnedCount = 0;
    let standaloneSharedNotesCount = 0;

    for (const folder of folders) {
      if (folder.parentId) {
        const key = `${folder.parentId}:${Boolean(folder.isShared)}`;
        childCounts[key] = (childCounts[key] || 0) + 1;
      }
    }

    for (const note of notes) {
      if (note.pinned && !note.isShared) pinnedCount += 1;
      if (note.isShared && (!note.folderId || !sharedFoldersById.has(note.folderId))) {
        standaloneSharedNotesCount += 1;
      }
      if (note.folderId) {
        perFolder[note.folderId] = (perFolder[note.folderId] || 0) + 1;
      }
    }

    return {
      counts: {
        folders: rootFolders.length,
        images: imageNotes.length,
        all: notes.length,
        pinned: pinnedCount,
        shared: sharedRootFolders.length + standaloneSharedNotesCount,
      },
      folderCounts: perFolder,
      childCountByFolderId: childCounts,
    };
  }, [notes, folders, rootFolders.length, sharedRootFolders.length, sharedFoldersById, imageNotes.length]);

  const filteredAndSortedNotes = useMemo(() => {
    const normalizedQuery = deferredSearchQuery.trim().toLowerCase();

    const filtered = notes.filter((note) => {
      if (activeFilter === 'Images') {
        if (!(note.attachmentUrl || note.attachmentId) || !isImageAttachmentName(note.attachmentName)) {
          return false;
        }
      }
      if (activeFilter === 'Pinned Notes' && (!note.pinned || note.isShared)) return false;
      if (activeFilter === 'Shared with Me') {
        if (!note.isShared) return false;
        if (!normalizedQuery && note.folderId && sharedFoldersById.has(note.folderId)) {
          return false;
        }
      }
      if (activeFolderId) {
        if (note.folderId !== activeFolderId) return false;
        if (Boolean(note.isShared) !== Boolean(activeFolder?.isShared)) return false;
      }

      if (!normalizedQuery) return true;

      const titleMatch = (note.title || '').toLowerCase().includes(normalizedQuery);
      const contentMatch = (note.content || '').toLowerCase().includes(normalizedQuery);
      const folderMatch = (note.folderName || '').toLowerCase().includes(normalizedQuery);
      return titleMatch || contentMatch || folderMatch;
    });

    return [...filtered].sort((a, b) => {
      const aPinned = Boolean(a.pinned) && !a.isShared;
      const bPinned = Boolean(b.pinned) && !b.isShared;
      if (aPinned !== bPinned) {
        return aPinned ? -1 : 1;
      }

      return getMillis(b.updatedAt || b.createdAt) - getMillis(a.updatedAt || a.createdAt);
    });
  }, [notes, activeFilter, activeFolderId, activeFolder?.isShared, sharedFoldersById, deferredSearchQuery]);

  const openCreateModal = useCallback(() => {
    setEditingNote(null);
    setModalMode('create');
    setFocusShareSection(false);
    setModalOpen(true);
  }, []);

  const openViewModal = useCallback((note) => {
    setEditingNote(note);
    setModalMode('view');
    setFocusShareSection(false);
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((note) => {
    setEditingNote(note);
    setModalMode('edit');
    setFocusShareSection(false);
    setModalOpen(true);
  }, []);

  const openShareModal = useCallback((note) => {
    setEditingNote(note);
    setModalMode('edit');
    setFocusShareSection(true);
    setModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    setModalOpen(false);
    setModalMode('create');
    setEditingNote(null);
    setFocusShareSection(false);
  }, []);

  const nativeBackHandlerRef = useRef(() => false);
  nativeBackHandlerRef.current = () => {
    if (modalOpen) {
      closeModal();
      return true;
    }
    if (folderModalOpen) {
      if (!folderSaving) setFolderModalOpen(false);
      return true;
    }
    if (deleteTarget) {
      if (!deleting) setDeleteTarget(null);
      return true;
    }
    if (folderDeleteTarget) {
      if (!deletingFolder) setFolderDeleteTarget(null);
      return true;
    }
    if (sidebarOpen && typeof window !== 'undefined' && window.innerWidth <= 1024) {
      setSidebarOpen(false);
      return true;
    }
    if (activeFolder) {
      setActiveFilter(activeFolder.parentId ? `folder:${activeFolder.parentId}` : 'Folders');
      return true;
    }
    if (activeFilter !== 'Folders') {
      setActiveFilter('Folders');
      return true;
    }
    return false;
  };

  useEffect(() => registerNativeBackHandler(() => nativeBackHandlerRef.current()), []);

  const handleQuickImageUpload = async (fileList) => {
    if (bulkUploading) return;
    const incoming = Array.from(fileList || []).filter((file) => isImageFile(file));
    if (incoming.length === 0) {
      toast.error('Please select image files (PNG, JPG, WebP, GIF).');
      return;
    }

    const valid = incoming.filter((f) => f.size <= MAX_IMAGE_INPUT_BYTES);
    if (valid.length < incoming.length) {
      toast.error(`Skipped image(s) larger than ${formatFileSize(MAX_IMAGE_INPUT_BYTES)}.`);
    }
    if (valid.length === 0) {
      if (imageUploadRef.current) imageUploadRef.current.value = '';
      return;
    }

    const { uniqueFiles, skippedDuplicates } = deduplicateUploadFiles(valid, notes, '');
    if (uniqueFiles.length === 0) {
      if (imageUploadRef.current) imageUploadRef.current.value = '';
      toast.success('Selected image(s) are already saved.');
      return;
    }

    setBulkUploading(true);
    setBulkProgress({ done: 0, total: uniqueFiles.length, chunkPercent: 0, label: '' });
    let successCount = 0;
    let completedCount = 0;
    let lastErr = '';

    await runWithConcurrency(uniqueFiles, 2, async (file) => {
      try {
        await addNote({
          title: deriveTitleFromFilename(file.name),
          content: '',
          category: 'Study',
          folderId: '',
          folderName: '',
          sharedWith: [],
          pinned: false,
          attachmentFile: file,
          onProgress: (p) => {
            setBulkProgress((prev) => ({
              ...prev,
              chunkPercent: p.percent,
              label: `${file.name} (${p.done}/${p.total} chunks)`,
            }));
          },
        });
        successCount += 1;
      } catch (err) {
        lastErr = err?.message || 'Upload failed';
      } finally {
        completedCount += 1;
        setBulkProgress({ done: completedCount, total: uniqueFiles.length, chunkPercent: 0, label: '' });
      }
    });

    setBulkUploading(false);
    setBulkProgress({ done: 0, total: 0, chunkPercent: 0, label: '' });
    if (imageUploadRef.current) imageUploadRef.current.value = '';

    if (successCount > 0) {
      toast.success(
        skippedDuplicates > 0
          ? `Saved ${successCount} image${successCount === 1 ? '' : 's'} (skipped ${skippedDuplicates} duplicate).`
          : `Saved ${successCount} image${successCount === 1 ? '' : 's'}!`
      );
    } else {
      toast.error(lastErr || 'Failed to upload image.');
    }
  };

  const handleCopySharedNote = useCallback(async (sharedNote) => {
    try {
      await addNote({
        title: `${sharedNote.title} (Copy)`,
        content: sharedNote.content || '',
        category: 'Study',
        pinned: false,
      });
      toast.success('Copied to your notes!');
    } catch {
      toast.error('Could not copy this note.');
    }
  }, [addNote]);

  const handleSaveNote = async (formData) => {
    try {
      const targetFolder = formData.folderId ? ownFoldersById.get(formData.folderId) : null;
      const inheritedMembers = targetFolder?.sharedWith || [];
      const movedIntoFolder =
        Boolean(editingNote) &&
        Boolean(formData.folderId) &&
        formData.folderId !== (editingNote?.folderId || '');
      const mergedSharedWith =
        editingNote && !movedIntoFolder
          ? formData.sharedWith
          : normalizeSharedEmails([...(formData.sharedWith || []), ...inheritedMembers]);

      if (editingNote) {
        await editNote(editingNote.id, {
          ...formData,
          sharedWith: mergedSharedWith,
        });
        toast.success('Note updated.');
      } else if (Array.isArray(formData.attachmentFiles) && formData.attachmentFiles.length > 1) {
        const { uniqueFiles, skippedDuplicates } = deduplicateUploadFiles(
          formData.attachmentFiles,
          notes,
          formData.folderId || ''
        );

        if (uniqueFiles.length === 0) {
          toast.success('All selected files already exist (duplicates removed).');
          closeModal();
          return;
        }

        let createdCount = 0;
        let lastErr = null;
        const results = await runWithConcurrency(uniqueFiles, 2, async (file) => {
          await addNote({
            ...formData,
            sharedWith: mergedSharedWith,
            title: deriveTitleFromFilename(file.name),
            attachmentFile: file,
            onProgress: (p) => {
              formData.onProgress?.({ ...p, fileName: file.name });
            },
          });
        });
        for (const res of results) {
          if (res.status === 'fulfilled') {
            createdCount += 1;
          } else {
            lastErr = res.reason;
          }
        }
        if (createdCount === 0 && lastErr) {
          throw lastErr;
        }
        toast.success(
          skippedDuplicates > 0
            ? `Saved ${createdCount} notes (removed ${skippedDuplicates} duplicate${
                skippedDuplicates === 1 ? '' : 's'
              }).`
            : `Saved ${createdCount} study notes!`
        );
      } else {
        if (!editingNote && formData.attachmentFile) {
          const { uniqueFiles } = deduplicateUploadFiles(
            [formData.attachmentFile],
            notes,
            formData.folderId || ''
          );
          if (uniqueFiles.length === 0) {
            throw new Error('This file already exists in the selected folder.');
          }
        }
        await addNote({
          ...formData,
          sharedWith: mergedSharedWith,
        });
        toast.success('Note created.');
      }
      if (mergedSharedWith?.length > 0) {
        void rememberFriends(mergedSharedWith);
      }
      closeModal();
    } catch (err) {
      toast.error(err?.message || 'Unable to save note. Please try again.');
      throw err;
    }
  };

  const handleBulkFolderUpload = async (fileList) => {
    if (!activeFolder || activeFolder.isShared || bulkUploading) return;
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const valid = [];
    const oversized = [];
    for (const file of incoming) {
      const limitBytes = isImageFile(file) ? MAX_IMAGE_INPUT_BYTES : MAX_ATTACHMENT_BYTES;
      if (file.size > limitBytes) {
        oversized.push(file.name);
      } else {
        valid.push(file);
      }
    }

    if (oversized.length > 0) {
      toast.error(`Skipped ${oversized.length} file(s) over 100 MB.`);
    }
    if (valid.length === 0) {
      if (bulkInputRef.current) bulkInputRef.current.value = '';
      return;
    }

    const { uniqueFiles, skippedDuplicates } = deduplicateUploadFiles(
      valid,
      notes,
      activeFolder.id
    );

    if (uniqueFiles.length === 0) {
      if (bulkInputRef.current) bulkInputRef.current.value = '';
      toast.success(
        `Skipped ${skippedDuplicates} duplicate ${skippedDuplicates === 1 ? 'file' : 'files'} already in ${activeFolder.name}.`
      );
      return;
    }

    setBulkUploading(true);
    setBulkProgress({ done: 0, total: uniqueFiles.length, chunkPercent: 0, label: '' });

    const inheritedMembers = normalizeSharedEmails(activeFolder.sharedWith);
    let successCount = 0;
    let completedCount = 0;
    let lastError = '';
    await runWithConcurrency(uniqueFiles, 2, async (file) => {
      try {
        await addNote({
          title: deriveTitleFromFilename(file.name),
          content: '',
          category: 'Study',
          folderId: activeFolder.id,
          folderName: activeFolder.name,
          sharedWith: inheritedMembers,
          pinned: false,
          attachmentFile: file,
          onProgress: (p) => {
            setBulkProgress((prev) => ({
              ...prev,
              chunkPercent: p.percent,
              label: `${file.name} (${p.done}/${p.total} chunks)`,
            }));
          },
        });
        successCount += 1;
      } catch (err) {
        lastError = err?.message || 'Upload failed';
      } finally {
        completedCount += 1;
        setBulkProgress({ done: completedCount, total: uniqueFiles.length, chunkPercent: 0, label: '' });
      }
    });

    setBulkUploading(false);
    setBulkProgress({ done: 0, total: 0, chunkPercent: 0, label: '' });
    if (bulkInputRef.current) bulkInputRef.current.value = '';

    if (successCount === uniqueFiles.length) {
      toast.success(
        skippedDuplicates > 0
          ? `Added ${successCount} ${successCount === 1 ? 'file' : 'files'} to ${activeFolder.name} (${skippedDuplicates} duplicate${skippedDuplicates === 1 ? '' : 's'} removed).`
          : `Added ${successCount} ${successCount === 1 ? 'file' : 'files'} to ${activeFolder.name}!`
      );
    } else if (successCount > 0) {
      toast.error(`Uploaded ${successCount} of ${uniqueFiles.length} files. ${lastError}`);
    } else {
      toast.error(lastError || 'Failed to upload files.');
    }
  };

  const duplicateNotesInActiveFolder = useMemo(() => {
    if (!activeFolderId || activeFolder?.isShared) return [];
    return findDuplicateNotesInFolder(notes, activeFolderId);
  }, [notes, activeFolderId, activeFolder?.isShared]);

  const handleRemoveFolderDuplicates = async () => {
    if (duplicateNotesInActiveFolder.length === 0 || cleaningDuplicates) return;
    setCleaningDuplicates(true);
    let removedCount = 0;
    try {
      const results = await runWithConcurrency(duplicateNotesInActiveFolder, 4, async (dup) => {
        await removeNote(dup.id, dup.attachmentPath, dup.attachmentId);
      });
      removedCount = results.filter((r) => r.status === 'fulfilled').length;
      if (removedCount < duplicateNotesInActiveFolder.length) {
        toast.error('Failed to remove some duplicate notes.');
      } else {
        toast.success(
          `Removed ${removedCount} duplicate ${removedCount === 1 ? 'note' : 'notes'}.`
        );
      }
    } finally {
      setCleaningDuplicates(false);
    }
  };

  const handleTogglePin = useCallback(async (note) => {
    try {
      await togglePin(note.id, note.pinned);
      setEditingNote((prev) =>
        prev && prev.id === note.id ? { ...prev, pinned: !note.pinned } : prev
      );
      toast.success(note.pinned ? 'Note unpinned.' : 'Note pinned to top.');
    } catch {
      toast.error('Failed to update pin status.');
    }
  }, [togglePin]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await removeNote(deleteTarget.id, deleteTarget.attachmentPath, deleteTarget.attachmentId);
      toast.success('Note deleted.');
      setDeleteTarget(null);
    } catch {
      toast.error('Failed to delete note. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const openNewFolderModal = (parentId = '') => {
    const validParent =
      typeof parentId === 'string' && ownFoldersById.has(parentId) ? parentId : '';
    const parent = validParent ? ownFoldersById.get(validParent) : null;
    setEditingFolder(null);
    setFolderParentId(validParent);
    setFolderNameInput('');
    setFolderSharedWith(normalizeSharedEmails(parent?.sharedWith));
    setFolderMemberInput('');
    setFolderMemberError('');
    setFolderError('');
    setFolderSaving(false);
    setFolderModalOpen(true);
  };

  const openEditFolderModal = (folder) => {
    if (!folder || folder.isShared) return;
    setEditingFolder(folder);
    setFolderParentId(folder.parentId || '');
    setFolderNameInput(folder.name || '');
    setFolderSharedWith(normalizeSharedEmails(folder.sharedWith));
    setFolderMemberInput('');
    setFolderMemberError('');
    setFolderError('');
    setFolderSaving(false);
    setFolderModalOpen(true);
  };

  const handleSaveFolderSubmit = async (event) => {
    event.preventDefault();
    const trimmed = folderNameInput.trim();
    if (!trimmed) {
      setFolderError('Please enter a folder name.');
      folderInputRef.current?.focus();
      return;
    }

    const siblingExists = ownFolders.some(
      (f) =>
        f.id !== editingFolder?.id &&
        (f.parentId || '') === folderParentId &&
        f.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (siblingExists) {
      setFolderError('A folder with this name already exists here.');
      return;
    }

    let finalMembers = folderSharedWith;
    const pendingEmail = folderMemberInput.trim().toLowerCase();
    const ownEmail = (user?.email || '').trim().toLowerCase();
    if (pendingEmail) {
      if (!EMAIL_PATTERN.test(pendingEmail)) {
        setFolderMemberError('Please enter a valid email address or clear the input.');
        return;
      }
      if (ownEmail && pendingEmail === ownEmail) {
        setFolderMemberError('You already own this folder.');
        return;
      }
      if (!folderSharedWith.includes(pendingEmail)) {
        finalMembers = [...folderSharedWith, pendingEmail].slice(0, MAX_SHARED_MEMBERS);
      }
    }

    setFolderSaving(true);
    try {
      if (editingFolder) {
        await editFolder(editingFolder.id, {
          name: trimmed,
          sharedWith: finalMembers,
          previousSharedWith: editingFolder.sharedWith || [],
        });
        toast.success(`Updated folder "${trimmed}".`);
      } else {
        const created = await addFolder({
          name: trimmed,
          parentId: folderParentId,
          sharedWith: finalMembers,
        });
        const parentName = folderParentId ? ownFoldersById.get(folderParentId)?.name : '';
        toast.success(
          parentName
            ? `Subfolder "${created.name}" created inside ${parentName}.`
            : `Folder "${created.name}" created.`
        );
      }
      if (finalMembers.length > 0) {
        void rememberFriends(finalMembers);
      }
      setFolderModalOpen(false);
    } catch (err) {
      setFolderError(err?.message || 'Could not save folder.');
    } finally {
      setFolderSaving(false);
    }
  };

  const requestDeleteFolder = (folder) => {
    setFolderDeleteTarget(folder);
  };

  const handleConfirmDeleteFolder = async () => {
    if (!folderDeleteTarget) return;
    setDeletingFolder(true);
    try {
      const target = folderDeleteTarget;
      await removeFolder(target.id);
      if (
        activeFilter === `folder:${target.id}` ||
        (activeFolder && activeFolderTrail.some((f) => f.id === target.id))
      ) {
        setActiveFilter(target.parentId ? `folder:${target.parentId}` : 'Folders');
      }
      toast.success(`Folder "${target.name}" deleted (notes kept).`);
      setFolderDeleteTarget(null);
    } catch {
      toast.error('Failed to remove folder.');
    } finally {
      setDeletingFolder(false);
    }
  };

  const parentFolderForModal = folderParentId ? ownFoldersById.get(folderParentId) || null : null;
  const showFoldersSection = activeFilter === 'Folders';
  const showSharedFoldersSection =
    activeFilter === 'Shared with Me' && sharedRootFolders.length > 0 && !searchQuery.trim();
  const showNotesSection = activeFilter !== 'Folders' || Boolean(searchQuery.trim());
  const currentHeadingLabel = activeFolder
    ? activeFolder.name
    : activeFilter === 'Folders'
      ? 'Search Results'
      : activeFilter;

  const renderFolderCard = (folder) => {
    const directNotes = folderCounts[folder.id] ?? 0;
    const childCount = childCountByFolderId[`${folder.id}:${Boolean(folder.isShared)}`] ?? 0;
    const sharedCount = Array.isArray(folder.sharedWith) ? folder.sharedWith.length : 0;
    const ownerLabel = folder.ownerName || folder.ownerEmail || 'Friend';

    return (
      <div
        key={folder.id}
        className={`folder-tile ${folder.isShared ? 'is-shared-folder' : ''}`}
      >
        <div className="folder-tile-top">
          <div className="folder-tile-status">
            {folder.isShared ? (
              <span className="folder-shared-pill" title={`Shared by ${ownerLabel}`}>
                <Users size={11} aria-hidden="true" />
                <span>By {ownerLabel}</span>
              </span>
            ) : sharedCount > 0 ? (
              <span
                className="folder-shared-pill"
                title={`Shared with ${sharedCount} ${sharedCount === 1 ? 'friend' : 'friends'}`}
              >
                <Users size={11} aria-hidden="true" />
                <span>{sharedCount}</span>
              </span>
            ) : null}
          </div>

          {!folder.isShared && (
            <div className="folder-tile-actions">
              <button
                type="button"
                className="folder-tile-action"
                onClick={() => openEditFolderModal(folder)}
                aria-label={`Add friends or edit ${folder.name}`}
                title="Add / Edit members"
              >
                <UserPlus size={14} />
              </button>
              <button
                type="button"
                className="folder-tile-action folder-tile-action-danger"
                onClick={() => requestDeleteFolder(folder)}
                aria-label={`Delete folder ${folder.name}`}
                title="Delete folder"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="folder-tile-btn"
          onClick={() => setActiveFilter(`folder:${folder.id}`)}
        >
          <span className="folder-graphic" aria-hidden="true">
            <span className="folder-tab" />
            <span className="folder-body">{getFolderInitials(folder.name)}</span>
          </span>
          <span className="folder-tile-name">{folder.name}</span>
          <span className="folder-tile-count">
            {childCount > 0
              ? `${childCount} ${childCount === 1 ? 'folder' : 'folders'} · ${directNotes} ${
                  directNotes === 1 ? 'note' : 'notes'
                }`
              : `${directNotes} ${directNotes === 1 ? 'note' : 'notes'}`}
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className={`dashboard-layout ${sidebarOpen ? 'is-sidebar-open' : ''}`}>
      <Sidebar
        activeFilter={activeFilter}
        onSelectFilter={setActiveFilter}
        counts={counts}
        folders={folders}
        folderCounts={folderCounts}
        onCreateNote={openCreateModal}
        onCreateFolder={openNewFolderModal}
        onDeleteFolder={requestDeleteFolder}
        user={user}
        onLogout={handleLogout}
        isOpen={sidebarOpen}
        onToggle={() => setSidebarOpen((prev) => !prev)}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="dashboard-main-wrap">
        <Header
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          theme={theme}
          onToggleTheme={toggleTheme}
          user={user}
          onLogout={handleLogout}
          onOpenSidebar={() => setSidebarOpen(true)}
          canInstallApp={canInstallApp}
          onInstallApp={handleInstallApp}
        />

        <main
          className={`dashboard-content ${
            activeFolder && !activeFolder.isShared && folderDragging ? 'is-folder-dragging' : ''
          }`}
          onDragOver={(e) => {
            if (!activeFolder || activeFolder.isShared || bulkUploading) return;
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
              setFolderDragging(true);
            }
          }}
          onDragLeave={(e) => {
            if (!activeFolder) return;
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setFolderDragging(false);
            }
          }}
          onDrop={(e) => {
            if (!activeFolder || activeFolder.isShared || bulkUploading) return;
            if (e.dataTransfer?.files?.length) {
              e.preventDefault();
              setFolderDragging(false);
              handleBulkFolderUpload(e.dataTransfer.files);
            }
          }}
        >
          {activeFolder && !activeFolder.isShared && folderDragging && (
            <div className="folder-drop-banner">
              <UploadCloud size={22} />
              <span>Drop PDFs or study files to add them to {activeFolder.name}</span>
            </div>
          )}

          {bulkUploading && (
            <div className="bulk-upload-banner" role="status">
              <Loader2 size={18} className="spin" />
              <div className="bulk-upload-content">
                <span>
                  Uploading {bulkProgress.done} of {bulkProgress.total} files
                  {bulkProgress.label ? ` — ${bulkProgress.label}` : ' (naming automatically from file names)...'}
                </span>
                {bulkProgress.chunkPercent > 0 && (
                  <div className="upload-progress-track" aria-hidden="true">
                    <div
                      className="upload-progress-fill"
                      style={{ width: `${bulkProgress.chunkPercent}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {canInstallApp && !installBannerDismissed && (
            <div className="pwa-install-banner" role="region" aria-label="Install NoteNest App">
              <div className="pwa-install-info">
                <span className="pwa-install-icon" aria-hidden="true">
                  <Smartphone size={18} />
                </span>
                <div>
                  <strong>Install NoteNest App</strong>
                  <span>Add NoteNest to your home screen for quick offline-ready access.</span>
                </div>
              </div>
              <div className="pwa-install-actions">
                <button
                  type="button"
                  className="btn btn-primary pwa-install-cta"
                  onClick={handleInstallApp}
                >
                  Install
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={dismissInstall}
                  aria-label="Dismiss install suggestion"
                  title="Dismiss"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          )}

          {showFoldersSection && (
            <>
              <section className="folders-section" aria-label="Study Folders">
                <div className="folders-header">
                  <div className="folders-title-group">
                    <h1>Study Folders</h1>
                    <span className="notes-count-pill">{rootFolders.length}</span>
                  </div>
                </div>

                <div className="folders-strip">
                  {rootFolders.map((folder) => renderFolderCard(folder))}

                  <button
                    type="button"
                    className="folder-add-tile"
                    onClick={() => openNewFolderModal('')}
                  >
                    <span className="folder-add-icon" aria-hidden="true">
                      <Plus size={18} />
                    </span>
                    <span className="folder-add-label">Add Folder</span>
                  </button>
                </div>
              </section>

              {!searchQuery.trim() && unfiledNotes.length > 0 && (
                <section className="dashboard-images-section" aria-label="Notes without folder">
                  <div className="folders-header">
                    <div className="folders-title-group">
                      <h2>Notes</h2>
                      <span className="notes-count-pill">{unfiledNotes.length}</span>
                    </div>
                    <div className="toolbar-controls">
                      <button
                        type="button"
                        className="btn btn-secondary folders-new-btn"
                        onClick={openCreateModal}
                      >
                        <Plus size={15} />
                        New Note
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost folders-new-btn"
                        onClick={() => setActiveFilter('All Notes')}
                      >
                        All Notes
                      </button>
                    </div>
                  </div>

                  <div className="notes-grid">
                    {unfiledNotes.map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        onView={openViewModal}
                        onEdit={openEditModal}
                        onShare={openShareModal}
                        onCopy={handleCopySharedNote}
                        onDelete={setDeleteTarget}
                        onTogglePin={handleTogglePin}
                      />
                    ))}
                  </div>
                </section>
              )}

              {!searchQuery.trim() && (
                <section className="dashboard-images-section" aria-label="Images">
                  <input
                    ref={imageUploadRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => handleQuickImageUpload(e.target.files)}
                  />
                  <div className="folders-header">
                    <div className="folders-title-group">
                      <h2>Images</h2>
                      <span className="notes-count-pill">{imageNotes.length}</span>
                    </div>
                    <div className="toolbar-controls">
                      <button
                        type="button"
                        className="btn btn-secondary folders-new-btn"
                        onClick={() => imageUploadRef.current?.click()}
                        disabled={bulkUploading}
                      >
                        <Camera size={15} />
                        Add Image
                      </button>
                      {imageNotes.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost folders-new-btn"
                          onClick={() => setActiveFilter('Images')}
                        >
                          View All
                        </button>
                      )}
                    </div>
                  </div>

                  {loading ? (
                    <Loading variant="skeletons" />
                  ) : imageNotes.length === 0 ? (
                    <button
                      type="button"
                      className="dashboard-images-empty"
                      onClick={() => imageUploadRef.current?.click()}
                      disabled={bulkUploading}
                    >
                      <ImageIcon size={24} aria-hidden="true" />
                      <span>No images yet — click here to add photos and display them on your dashboard</span>
                    </button>
                  ) : (
                    <div className="notes-grid">
                      {imageNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          onView={openViewModal}
                          onEdit={openEditModal}
                          onShare={openShareModal}
                          onCopy={handleCopySharedNote}
                          onDelete={setDeleteTarget}
                          onTogglePin={handleTogglePin}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}

          {showSharedFoldersSection && (
            <section className="folders-section" aria-label="Shared Study Folders">
              <div className="folders-header">
                <div className="folders-title-group">
                  <h1>Shared Folders</h1>
                  <span className="notes-count-pill">{sharedRootFolders.length}</span>
                </div>
              </div>

              <div className="folders-strip">
                {sharedRootFolders.map((folder) => renderFolderCard(folder))}
              </div>
            </section>
          )}

          {showNotesSection && (
            <>
              <section className="notes-toolbar" aria-label="Notes controls">
                <div className="toolbar-heading">
                  {activeFolder ? (
                    <div className="folder-view-header">
                      <button
                        type="button"
                        className="btn btn-secondary folder-back-btn"
                        onClick={() =>
                          setActiveFilter(
                            activeFolder.parentId
                              ? `folder:${activeFolder.parentId}`
                              : activeFolder.isShared
                                ? 'Shared with Me'
                                : 'Folders'
                          )
                        }
                      >
                        <ArrowLeft size={15} />
                        Back
                      </button>

                      <nav className="folder-breadcrumbs" aria-label="Folder path">
                        <button
                          type="button"
                          className="breadcrumb-link"
                          onClick={() =>
                            setActiveFilter(activeFolder.isShared ? 'Shared with Me' : 'Folders')
                          }
                        >
                          {activeFolder.isShared ? 'Shared with Me' : 'Study Folders'}
                        </button>
                        {activeFolderTrail.map((crumb, idx) => {
                          const isLast = idx === activeFolderTrail.length - 1;
                          return (
                            <span key={crumb.id} className="breadcrumb-segment">
                              <ChevronRight size={14} aria-hidden="true" />
                              {isLast ? (
                                <span className="breadcrumb-current">{crumb.name}</span>
                              ) : (
                                <button
                                  type="button"
                                  className="breadcrumb-link"
                                  onClick={() => setActiveFilter(`folder:${crumb.id}`)}
                                >
                                  {crumb.name}
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </nav>

                      <span className="notes-count-pill">
                        {filteredAndSortedNotes.length}{' '}
                        {filteredAndSortedNotes.length === 1 ? 'note' : 'notes'}
                      </span>

                      {activeFolder.isShared && (
                        <span className="shared-badge shared-badge-primary">
                          <Users size={12} aria-hidden="true" />
                          By {activeFolder.ownerName || activeFolder.ownerEmail || 'Friend'}
                        </span>
                      )}
                    </div>
                  ) : (
                    <>
                      <h2>
                        {activeFilter === 'Shared with Me' && sharedRootFolders.length > 0
                          ? 'Shared Notes'
                          : currentHeadingLabel}
                      </h2>
                      <span className="notes-count-pill">
                        {filteredAndSortedNotes.length}{' '}
                        {filteredAndSortedNotes.length === 1 ? 'note' : 'notes'}
                      </span>
                    </>
                  )}
                </div>

                <div className="toolbar-controls">
                  {activeFilter === 'Images' && (
                    <>
                      <input
                        ref={imageUploadRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="sr-only"
                        onChange={(e) => handleQuickImageUpload(e.target.files)}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary toolbar-subfolder-btn"
                        onClick={() => imageUploadRef.current?.click()}
                        disabled={bulkUploading}
                      >
                        <Camera size={15} />
                        Add Image
                      </button>
                    </>
                  )}

                  {activeFolder && !activeFolder.isShared && (
                    <>
                      <input
                        ref={bulkInputRef}
                        type="file"
                        multiple
                        className="sr-only"
                        onChange={(e) => handleBulkFolderUpload(e.target.files)}
                      />
                      {duplicateNotesInActiveFolder.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary toolbar-subfolder-btn"
                          onClick={handleRemoveFolderDuplicates}
                          disabled={cleaningDuplicates}
                          title="Remove duplicate notes in this folder"
                        >
                          {cleaningDuplicates ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <Trash2 size={15} />
                          )}
                          Remove Duplicates ({duplicateNotesInActiveFolder.length})
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary toolbar-subfolder-btn"
                        onClick={() => bulkInputRef.current?.click()}
                        disabled={bulkUploading}
                        title="Upload multiple PDFs or files at once"
                      >
                        <UploadCloud size={15} />
                        Upload PDFs
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary toolbar-subfolder-btn"
                        onClick={() => openNewFolderModal(activeFolder.id)}
                      >
                        <FolderPlus size={15} />
                        Subfolder
                      </button>
                    </>
                  )}

                  {(!activeFolder || !activeFolder.isShared) && (
                    <button
                      type="button"
                      className={`btn btn-primary ${activeFolder ? '' : 'toolbar-new-btn'}`}
                      onClick={openCreateModal}
                    >
                      <Plus size={16} />
                      {activeFolder ? 'Add Note' : 'New Note'}
                    </button>
                  )}
                </div>
              </section>

              {activeFolder && activeChildFolders.length > 0 && !searchQuery.trim() && (
                <section className="subfolders-section" aria-label="Subfolders">
                  <div className="folders-strip">
                    {activeChildFolders.map((folder) => renderFolderCard(folder))}
                    {!activeFolder.isShared && (
                      <button
                        type="button"
                        className="folder-add-tile"
                        onClick={() => openNewFolderModal(activeFolder.id)}
                      >
                        <span className="folder-add-icon" aria-hidden="true">
                          <Plus size={18} />
                        </span>
                        <span className="folder-add-label">Add Subfolder</span>
                      </button>
                    )}
                  </div>
                </section>
              )}

              {error && (
                <div className="dashboard-error" role="alert">
                  <AlertCircle size={18} />
                  <span>{error}</span>
                </div>
              )}

              {loading ? (
                <Loading variant="skeletons" />
              ) : filteredAndSortedNotes.length === 0 ? (
                (activeFolder && activeChildFolders.length > 0 && !searchQuery.trim()) ||
                (activeFilter === 'Shared with Me' &&
                  sharedRootFolders.length > 0 &&
                  !searchQuery.trim()) ? null : (
                  <EmptyState
                    searchQuery={searchQuery}
                    activeFilter={activeFilter}
                    folderName={activeFolder?.name || ''}
                    onCreateNote={openCreateModal}
                    onResetFilters={() => {
                      setSearchQuery('');
                      if (!searchQuery.trim()) {
                        setActiveFilter(
                          activeFolder?.parentId
                            ? `folder:${activeFolder.parentId}`
                            : activeFolder?.isShared
                              ? 'Shared with Me'
                              : 'Folders'
                        );
                      }
                    }}
                  />
                )
              ) : (
                <section className="notes-grid" aria-label="Notes list">
                  {filteredAndSortedNotes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      onView={openViewModal}
                      onEdit={openEditModal}
                      onShare={openShareModal}
                      onCopy={handleCopySharedNote}
                      onDelete={setDeleteTarget}
                      onTogglePin={handleTogglePin}
                    />
                  ))}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      <NoteModal
        isOpen={modalOpen}
        mode={modalMode}
        note={editingNote}
        defaultFolderId={activeFolder && !activeFolder.isShared ? activeFolder.id : ''}
        folders={folders}
        currentUserEmail={user?.email || ''}
        suggestedFriends={suggestedFriends}
        onDirectorySearch={searchDirectory}
        focusShareSection={focusShareSection}
        onClose={closeModal}
        onSave={handleSaveNote}
        onCreateFolder={addFolder}
        onCopyToMyNotes={handleCopySharedNote}
      />

      {folderModalOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="folder-modal-title"
          onClick={() => {
            if (!folderSaving) setFolderModalOpen(false);
          }}
        >
          <div className="confirm-card folder-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ marginBottom: 14 }}>
              <div>
                <h2 id="folder-modal-title" style={{ fontSize: '1.1rem', margin: 0 }}>
                  {editingFolder
                    ? `Edit & Share "${editingFolder.name}"`
                    : parentFolderForModal
                      ? `New Subfolder in ${parentFolderForModal.name}`
                      : 'New Study Folder'}
                </h2>
                <p className="modal-subtitle">
                  {editingFolder
                    ? 'Rename this folder or add friends to share all notes inside.'
                    : parentFolderForModal
                      ? `Created inside ${parentFolderForModal.name}.`
                      : 'Organize study PDFs and share them with friends.'}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFolderModalOpen(false)}
                disabled={folderSaving}
                aria-label="Close folder dialog"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveFolderSubmit} noValidate>
              <div className="form-group">
                <label htmlFor="new-folder-name">Folder Name</label>
                <input
                  ref={folderInputRef}
                  id="new-folder-name"
                  type="text"
                  className={`modal-input ${folderError ? 'has-error' : ''}`}
                  placeholder={
                    parentFolderForModal
                      ? 'e.g., Practice Sets, Formulas'
                      : 'e.g., Aptitude, DSA, Semester 5'
                  }
                  maxLength={60}
                  value={folderNameInput}
                  onChange={(e) => {
                    setFolderNameInput(e.target.value);
                    if (folderError) setFolderError('');
                  }}
                />
                {folderError && <p className="field-error">{folderError}</p>}
              </div>

              <div style={{ marginTop: 14 }}>
                <ShareFriendsPicker
                  inputId="folder-member-input"
                  label="Share Folder with Friends"
                  memberInput={folderMemberInput}
                  onMemberInputChange={setFolderMemberInput}
                  memberError={folderMemberError}
                  onMemberErrorChange={setFolderMemberError}
                  selectedEmails={folderSharedWith}
                  onChangeSelectedEmails={setFolderSharedWith}
                  suggestedFriends={suggestedFriends}
                  onDirectorySearch={searchDirectory}
                  currentUserEmail={user?.email || ''}
                  disabled={folderSaving}
                  emptyHint="Friends added here can open this folder and view all notes & PDFs inside."
                />
              </div>

              <div className="confirm-actions" style={{ marginTop: 18 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setFolderModalOpen(false)}
                  disabled={folderSaving}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={folderSaving}>
                  {folderSaving ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      Saving...
                    </>
                  ) : editingFolder ? (
                    'Save Folder'
                  ) : (
                    'Create Folder'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {folderDeleteTarget && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-folder-modal-title"
          onClick={() => {
            if (!deletingFolder) setFolderDeleteTarget(null);
          }}
        >
          <div className="confirm-card" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-header">
              <div className="confirm-icon" aria-hidden="true">
                <Trash2 size={20} />
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFolderDeleteTarget(null)}
                disabled={deletingFolder}
                aria-label="Close folder delete confirmation"
              >
                <X size={18} />
              </button>
            </div>

            <h3 id="delete-folder-modal-title">
              Delete folder &ldquo;{folderDeleteTarget.name}&rdquo;?
            </h3>
            <p className="confirm-message">
              Warning: Deleting this folder will also remove any subfolders inside it. Your study
              notes will not be deleted and will stay available under All Notes.
            </p>

            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setFolderDeleteTarget(null)}
                disabled={deletingFolder}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleConfirmDeleteFolder}
                disabled={deletingFolder}
              >
                {deletingFolder ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Deleting...
                  </>
                ) : (
                  'Delete Folder'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div className="confirm-card" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-header">
              <div className="confirm-icon" aria-hidden="true">
                <Trash2 size={20} />
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                aria-label="Close confirmation dialog"
              >
                <X size={18} />
              </button>
            </div>

            <h3 id="delete-modal-title">Delete this note?</h3>
            <p className="confirm-message">
              &ldquo;{deleteTarget.title}&rdquo; will be permanently removed from your account.
              This action cannot be undone.
            </p>

            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleConfirmDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Deleting...
                  </>
                ) : (
                  'Delete Note'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
