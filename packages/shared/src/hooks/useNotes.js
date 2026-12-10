import { useCallback, useEffect, useState } from 'react';
import {
  createNote,
  deleteNote,
  subscribeToUserNotes,
  togglePinNote,
  updateNote,
} from '../services/noteService.js';

export function useNotes(uid, userEmail = '', userName = '') {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(Boolean(uid));
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!uid) {
      setNotes([]);
      setLoading(false);
      setError(null);
      return undefined;
    }

    setLoading(true);
    setError(null);

    const unsubscribe = subscribeToUserNotes(
      uid,
      userEmail,
      (fetchedNotes) => {
        setNotes(fetchedNotes);
        setLoading(false);
      },
      (err) => {
        const message =
          err?.code === 'permission-denied' || /insufficient permissions/i.test(err?.message || '')
            ? 'Firestore permission denied. Publish firestore.rules in Firebase Console → Firestore Database → Rules.'
            : err?.message || 'Failed to sync notes from Firestore.';
        setError(message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [uid, userEmail]);

  const addNote = useCallback(
    async (noteData) => {
      if (!uid) throw new Error('You must be signed in to create a note.');
      return createNote(uid, {
        ...noteData,
        ownerEmail: userEmail,
        ownerName: userName,
      });
    },
    [uid, userEmail, userName]
  );

  const editNote = useCallback(
    async (noteId, noteData) => {
      if (!uid) throw new Error('You must be signed in to update a note.');
      return updateNote(uid, noteId, {
        ...noteData,
        ownerEmail: userEmail,
        ownerName: userName,
      });
    },
    [uid, userEmail, userName]
  );

  const togglePin = useCallback(async (noteId, currentPinned) => {
    return togglePinNote(noteId, currentPinned);
  }, []);

  const removeNote = useCallback(async (noteId, attachmentPath, attachmentId) => {
    return deleteNote(noteId, attachmentPath, attachmentId);
  }, []);

  return {
    notes,
    loading,
    error,
    addNote,
    editNote,
    togglePin,
    removeNote,
  };
}
