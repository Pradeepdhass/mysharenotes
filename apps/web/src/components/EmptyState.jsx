import { FileText, FolderOpen, Image as ImageIcon, Pin, Plus, SearchX, Users } from 'lucide-react';

export default function EmptyState({
  searchQuery = '',
  activeFilter = 'All Notes',
  folderName = '',
  onCreateNote,
  onResetFilters,
}) {
  const hasSearch = Boolean(searchQuery.trim());

  if (hasSearch) {
    return (
      <div className="empty-state">
        <div className="empty-icon-wrap" aria-hidden="true">
          <SearchX size={26} />
        </div>
        <h3>No matching notes</h3>
        <p>
          Nothing matched &ldquo;{searchQuery.trim()}&rdquo;
          {folderName ? ` in ${folderName}` : ''}.
        </p>
        <div className="empty-actions">
          <button type="button" className="btn btn-secondary" onClick={onResetFilters}>
            Clear Search
          </button>
          <button type="button" className="btn btn-primary" onClick={onCreateNote}>
            <Plus size={18} />
            Create Note
          </button>
        </div>
      </div>
    );
  }

  if (folderName) {
    return (
      <div className="empty-state">
        <div className="empty-icon-wrap" aria-hidden="true">
          <FolderOpen size={26} />
        </div>
        <h3>{folderName} is empty</h3>
        <p>Add study notes or PDFs to organize them inside this folder.</p>
        <div className="empty-actions">
          <button type="button" className="btn btn-secondary" onClick={onResetFilters}>
            All Folders
          </button>
          <button type="button" className="btn btn-primary" onClick={onCreateNote}>
            <Plus size={18} />
            Add Note to {folderName}
          </button>
        </div>
      </div>
    );
  }

  if (activeFilter === 'Images') {
    return (
      <div className="empty-state">
        <div className="empty-icon-wrap" aria-hidden="true">
          <ImageIcon size={26} />
        </div>
        <h3>No images saved yet</h3>
        <p>Upload photos or study diagrams and they will appear here and on your dashboard.</p>
        <button type="button" className="btn btn-primary" onClick={onCreateNote}>
          <Plus size={18} />
          Add Image
        </button>
      </div>
    );
  }

  if (activeFilter === 'Pinned Notes') {
    return (
      <div className="empty-state">
        <div className="empty-icon-wrap" aria-hidden="true">
          <Pin size={26} />
        </div>
        <h3>No pinned notes</h3>
        <p>Pin important study notes to keep them at the top of your workspace.</p>
        <button type="button" className="btn btn-secondary" onClick={onResetFilters}>
          Study Folders
        </button>
      </div>
    );
  }

  if (activeFilter === 'Shared with Me') {
    return (
      <div className="empty-state">
        <div className="empty-icon-wrap" aria-hidden="true">
          <Users size={26} />
        </div>
        <h3>No shared notes yet</h3>
        <p>Notes shared with your email by study friends will appear here automatically.</p>
        <button type="button" className="btn btn-secondary" onClick={onResetFilters}>
          Study Folders
        </button>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <div className="empty-icon-wrap" aria-hidden="true">
        <FileText size={26} />
      </div>
      <h3>No study notes yet</h3>
      <p>Create study notes, organize them into subject folders, and share PDFs with friends.</p>
      <button type="button" className="btn btn-primary" onClick={onCreateNote}>
        <Plus size={18} />
        Create Your First Note
      </button>
    </div>
  );
}
