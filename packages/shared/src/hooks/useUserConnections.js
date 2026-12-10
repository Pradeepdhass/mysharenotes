import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  saveFriendsToProfile,
  searchUserDirectory,
  subscribeToUserConnections,
} from '../services/userService.js';

export function useUserConnections(user, notes = [], folders = []) {
  const [savedFriends, setSavedFriends] = useState([]);
  const [directoryUsers, setDirectoryUsers] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const searchTimerRef = useRef(null);
  const lastQueryRef = useRef('');

  useEffect(() => {
    if (!user?.uid) {
      setSavedFriends([]);
      setDirectoryUsers([]);
      setSearchResults([]);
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

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      unsubscribe();
    };
  }, [user?.uid]);

  const searchDirectory = useCallback(
    (rawQuery) => {
      const cleaned = String(rawQuery || '').trim().toLowerCase();
      lastQueryRef.current = cleaned;

      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }

      if (!cleaned || cleaned.length < 2 || !user?.uid) {
        setSearchResults([]);
        return;
      }

      searchTimerRef.current = setTimeout(() => {
        searchUserDirectory(cleaned, user.uid)
          .then((matches) => {
            if (lastQueryRef.current === cleaned) {
              setSearchResults(matches);
            }
          })
          .catch(() => {});
      }, 220);
    },
    [user?.uid]
  );

  const suggestedFriends = useMemo(() => {
    const ownEmail = (user?.email || '').trim().toLowerCase();
    const byEmail = new Map();

    // 1. Registered NoteNest users from bounded directory fetch + prefix search results
    for (const entry of [...directoryUsers, ...searchResults]) {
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
  }, [user?.email, directoryUsers, searchResults, savedFriends, notes, folders]);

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
    searchDirectory,
    rememberFriends,
  };
}
