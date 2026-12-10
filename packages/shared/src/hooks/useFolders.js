import { useCallback, useEffect, useState } from 'react';
import {
  createStudyFolder,
  deleteStudyFolder,
  subscribeToStudyFolders,
  updateStudyFolder,
} from '../services/folderService.js';

export function useFolders(uid, userEmail = '', userName = '') {
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(Boolean(uid));

  useEffect(() => {
    if (!uid) {
      setFolders([]);
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    const unsubscribe = subscribeToStudyFolders(
      uid,
      userEmail,
      (items) => {
        setFolders(items);
        setLoading(false);
      },
      () => {
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [uid, userEmail]);

  const addFolder = useCallback(
    async (nameOrData, parentId = '') => {
      if (!uid) throw new Error('You must be signed in to create a folder.');
      const payload =
        typeof nameOrData === 'string'
          ? { name: nameOrData, parentId }
          : nameOrData;
      return createStudyFolder(uid, {
        ...payload,
        ownerEmail: userEmail,
        ownerName: userName,
      });
    },
    [uid, userEmail, userName]
  );

  const editFolder = useCallback(
    async (folderId, data) => {
      if (!uid) throw new Error('You must be signed in to update a folder.');
      return updateStudyFolder(
        uid,
        folderId,
        {
          ...data,
          ownerEmail: userEmail,
          ownerName: userName,
        },
        folders
      );
    },
    [uid, userEmail, userName, folders]
  );

  const removeFolder = useCallback(
    async (folderId) => {
      if (!uid) throw new Error('You must be signed in to delete a folder.');
      return deleteStudyFolder(uid, folderId, folders);
    },
    [uid, folders]
  );

  return {
    folders,
    loading,
    addFolder,
    editFolder,
    removeFolder,
  };
}
