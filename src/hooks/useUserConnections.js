import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  saveFriendsToProfile,
  subscribeToUserConnections,
} from '../services/userService';

export function useUserConnections(user, notes = [], folders = []) {
  const [savedFriends, setSavedFriends] = useState([]);
  const [directoryUsers, setDirectoryUsers] = useState([]);

  useEffect(() => {
    if (!user?.uid) {
      setSavedFriends([]);
      setDirectoryUsers([]);
      return undefined;
    }

    const unsubscribe = subscribeToUserConnections(
      user.uid,
      (profile) => {
        setSavedFriends(Array.isArray(profile?.friends) ? profile.friends : []);
      },
      (users) => {
        setDirectoryUsers(users);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  const suggestedFriends = useMemo(() => {
    const ownEmail = (user?.email || '').trim().toLowerCase();
    const byEmail = new Map();

    // 1. Registered NoteNest users from userDirectory
    for (const entry of directoryUsers) {
      const email = (entry.email || '').trim().toLowerCase();
      if (!email || email === ownEmail) continue;
      byEmail.set(email, {
        email,
        displayName: entry.displayName || email.split('@')[0],
        isRegistered: true,
        isSaved: savedFriends.includes(email),
      });
    }

    // 2. Saved friends & anyone previously shared with on notes or folders
    const historicalEmails = new Set(savedFriends);
    for (const item of [...notes, ...folders]) {
      if (Array.isArray(item.sharedWith)) {
        for (const email of item.sharedWith) {
          if (typeof email === 'string' && email.trim()) {
            historicalEmails.add(email.trim().toLowerCase());
          }
        }
      }
      if (item.isShared && item.ownerEmail) {
        historicalEmails.add(item.ownerEmail.trim().toLowerCase());
      }
    }

    for (const email of historicalEmails) {
      if (!email || email === ownEmail) continue;
      if (!byEmail.has(email)) {
        byEmail.set(email, {
          email,
          displayName: email.split('@')[0],
          isRegistered: false,
          isSaved: true,
        });
      } else {
        const existing = byEmail.get(email);
        byEmail.set(email, { ...existing, isSaved: true });
      }
    }

    return Array.from(byEmail.values()).sort((a, b) => {
      if (a.isSaved !== b.isSaved) return a.isSaved ? -1 : 1;
      return (a.displayName || a.email).localeCompare(b.displayName || b.email, undefined, {
        sensitivity: 'base',
      });
    });
  }, [user?.email, directoryUsers, savedFriends, notes, folders]);

  const rememberFriends = useCallback(
    async (emails = []) => {
      if (!user?.uid || !Array.isArray(emails) || emails.length === 0) return;
      await saveFriendsToProfile(user, savedFriends, emails);
    },
    [user, savedFriends]
  );

  return {
    savedFriends,
    directoryUsers,
    suggestedFriends,
    rememberFriends,
  };
}
