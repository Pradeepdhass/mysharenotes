import { UserPlus, X } from 'lucide-react';
import { MAX_SHARED_MEMBERS } from '../services/noteService';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ShareFriendsPicker({
  inputId = 'share-member-input',
  label = 'Share with Friends',
  inputRef,
  memberInput,
  onMemberInputChange,
  memberError,
  onMemberErrorChange,
  selectedEmails = [],
  onChangeSelectedEmails,
  suggestedFriends = [],
  currentUserEmail = '',
  disabled = false,
  emptyHint = 'Add friends by name or email so they can view this in Shared with Me.',
}) {
  const normalizedOwnEmail = (currentUserEmail || '').trim().toLowerCase();

  const addEmail = (rawEmail) => {
    const candidate = (rawEmail || '').trim().toLowerCase();
    if (!candidate) {
      onMemberErrorChange("Enter a friend's email address.");
      return;
    }
    if (!EMAIL_PATTERN.test(candidate)) {
      onMemberErrorChange('Please enter a valid email address.');
      return;
    }
    if (normalizedOwnEmail && candidate === normalizedOwnEmail) {
      onMemberErrorChange('You already own this item.');
      return;
    }
    if (selectedEmails.includes(candidate)) {
      onMemberErrorChange('This friend is already added.');
      return;
    }
    if (selectedEmails.length >= MAX_SHARED_MEMBERS) {
      onMemberErrorChange(`You can share with up to ${MAX_SHARED_MEMBERS} friends.`);
      return;
    }

    onChangeSelectedEmails([...selectedEmails, candidate]);
    onMemberInputChange('');
    onMemberErrorChange('');
  };

  const query = memberInput.trim().toLowerCase();
  const availableSuggestions = suggestedFriends.filter(
    (friend) => !selectedEmails.includes(friend.email)
  );

  const filteredMatches = query
    ? availableSuggestions.filter(
        (friend) =>
          friend.email.includes(query) ||
          (friend.displayName || '').toLowerCase().includes(query)
      )
    : availableSuggestions;

  const quickChips = filteredMatches.slice(0, 6);

  return (
    <div className="form-group">
      <label htmlFor={inputId}>{label}</label>

      <div className="share-input-row">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          className={`modal-input ${memberError ? 'has-error' : ''}`}
          placeholder="Search friend by name or enter email"
          value={memberInput}
          onChange={(e) => {
            onMemberInputChange(e.target.value);
            if (memberError) onMemberErrorChange('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (
                query &&
                !EMAIL_PATTERN.test(query) &&
                filteredMatches.length === 1
              ) {
                addEmail(filteredMatches[0].email);
              } else {
                addEmail(memberInput);
              }
            }
          }}
          disabled={disabled}
        />
        <button
          type="button"
          className="btn btn-secondary share-add-btn"
          onClick={() => addEmail(memberInput)}
          disabled={disabled}
        >
          <UserPlus size={16} />
          Add
        </button>
      </div>

      {memberError && <p className="field-error">{memberError}</p>}

      {quickChips.length > 0 && (
        <div className="quick-friends-box">
          <span className="quick-friends-label">
            {query ? 'Matching users:' : 'Quick add friends:'}
          </span>
          <div className="quick-friends-list">
            {quickChips.map((friend) => (
              <button
                key={friend.email}
                type="button"
                className="quick-friend-chip"
                onClick={() => addEmail(friend.email)}
                disabled={disabled}
                title={friend.email}
              >
                <PlusIcon />
                <span>{friend.displayName}</span>
                {friend.displayName.toLowerCase() !== friend.email.split('@')[0] && (
                  <span className="quick-friend-email">({friend.email})</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedEmails.length > 0 ? (
        <div className="member-chips" style={{ marginTop: 10 }}>
          {selectedEmails.map((email) => (
            <span key={email} className="member-chip">
              <span>{email}</span>
              <button
                type="button"
                className="member-remove-btn"
                onClick={() =>
                  onChangeSelectedEmails(selectedEmails.filter((item) => item !== email))
                }
                aria-label={`Remove ${email}`}
                disabled={disabled}
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="share-hint" style={{ marginTop: 8 }}>
          {emptyHint}
        </p>
      )}
    </div>
  );
}

function PlusIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
