import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  FolderKanban,
  Image as ImageIcon,
  LogOut,
  NotebookPen,
  Pin,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'Folders', label: 'Study Folders', icon: FolderKanban, key: 'folders' },
  { id: 'All Notes', label: 'All Notes', icon: FileText, key: 'all' },
  { id: 'Images', label: 'Images', icon: ImageIcon, key: 'images' },
  { id: 'Pinned Notes', label: 'Pinned', icon: Pin, key: 'pinned' },
  { id: 'Shared with Me', label: 'Shared with Me', icon: Users, key: 'shared' },
];

export default function Sidebar({
  activeFilter,
  onSelectFilter,
  counts,
  folders = [],
  folderCounts = {},
  onCreateNote,
  onCreateFolder,
  onDeleteFolder,
  user,
  onLogout,
  isOpen,
  onToggle,
  onClose,
}) {
  const displayName = user?.displayName || user?.email?.split('@')[0] || 'User';
  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  const handleFilterClick = (filterId) => {
    onSelectFilter(filterId);
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
      onClose();
    }
  };

  const ownFolders = folders.filter((f) => !f.isShared);
  const folderIds = new Set(ownFolders.map((f) => f.id));
  const rootFolders = ownFolders.filter((f) => !f.parentId || !folderIds.has(f.parentId));

  const renderFolderTree = (folder, depth = 0) => {
    const filterId = `folder:${folder.id}`;
    const isActive = activeFilter === filterId;
    const children = ownFolders.filter((f) => f.parentId === folder.id);

    return (
      <li key={folder.id}>
        <div
          className="nav-folder-row"
          style={isOpen && depth > 0 ? { paddingLeft: `${Math.min(depth, 3) * 14}px` } : undefined}
        >
          <button
            type="button"
            className={`nav-item nav-folder-item ${isActive ? 'is-active' : ''}`}
            onClick={() => handleFilterClick(filterId)}
            aria-current={isActive ? 'page' : undefined}
            title={!isOpen ? folder.name : undefined}
          >
            <span className="nav-item-left">
              <Folder size={17} aria-hidden="true" />
              <span className="nav-folder-name">{folder.name}</span>
            </span>
            <span className="nav-count">{folderCounts[folder.id] ?? 0}</span>
          </button>
          <button
            type="button"
            className="nav-folder-delete"
            onClick={() => onDeleteFolder?.(folder)}
            aria-label={`Delete folder ${folder.name}`}
            title="Delete folder"
          >
            <Trash2 size={13} />
          </button>
        </div>
        {isOpen && children.length > 0 && (
          <ul className="nav-list nav-sublist">
            {children.map((child) => renderFolderTree(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <div
        className={`sidebar-backdrop ${isOpen ? 'is-visible' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className={`sidebar ${isOpen ? 'is-open' : 'is-collapsed'}`}
        aria-label="Workspace navigation"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <div className="brand-mark" aria-hidden="true" title="NoteNest">
              <NotebookPen size={19} />
            </div>
            <div className="brand-text">
              <span className="brand-name">NoteNest</span>
              <span className="brand-sub">Study Notes</span>
            </div>

            <button
              type="button"
              className="icon-btn sidebar-collapse-btn"
              onClick={onToggle}
              aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
              title={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            >
              {isOpen ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
            </button>

            <button
              type="button"
              className="icon-btn sidebar-mobile-close-btn"
              onClick={onClose}
              aria-label="Close navigation menu"
            >
              <X size={20} />
            </button>
          </div>

          <button
            type="button"
            className="btn btn-primary sidebar-create-btn"
            onClick={() => {
              onCreateNote();
              if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
                onClose();
              }
            }}
            title={!isOpen ? 'Create Note' : undefined}
            aria-label="Create Note"
          >
            <Plus size={18} />
            <span className="sidebar-label">Create Note</span>
          </button>

          <nav className="sidebar-nav">
            <div className="nav-section">
              <ul className="nav-list">
                {NAV_ITEMS.map(({ id, label, icon: Icon, key }) => {
                  const isActive = activeFilter === id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className={`nav-item ${isActive ? 'is-active' : ''}`}
                        onClick={() => handleFilterClick(id)}
                        aria-current={isActive ? 'page' : undefined}
                        title={!isOpen ? label : undefined}
                      >
                        <span className="nav-item-left">
                          <Icon size={18} aria-hidden="true" />
                          <span className="sidebar-label">{label}</span>
                        </span>
                        <span className="nav-count">{counts[key] ?? 0}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="nav-section">
              <div className="nav-section-header">
                <p className="nav-section-title">Folders</p>
                <button
                  type="button"
                  className="nav-add-btn"
                  onClick={() => {
                    onCreateFolder?.('');
                    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
                      onClose();
                    }
                  }}
                  aria-label="Create study folder"
                  title="New Folder"
                >
                  <Plus size={15} />
                </button>
              </div>

              {rootFolders.length === 0 ? (
                <button
                  type="button"
                  className="nav-empty-folder-btn"
                  onClick={() => {
                    onCreateFolder?.('');
                    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
                      onClose();
                    }
                  }}
                  title={!isOpen ? 'New Folder' : undefined}
                >
                  <Plus size={16} />
                  <span className="sidebar-label">New Folder</span>
                </button>
              ) : (
                <ul className="nav-list">
                  {rootFolders.map((folder) => renderFolderTree(folder, 0))}
                </ul>
              )}
            </div>
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="sidebar-user-row">
            <div className="sidebar-user" title={!isOpen ? `${displayName} (${user?.email || ''})` : undefined}>
              <div className="user-avatar user-avatar-sm" aria-hidden="true">
                {initials || 'U'}
              </div>
              <div className="user-meta">
                <p className="user-name" title={displayName}>
                  {displayName}
                </p>
                <p className="user-email" title={user?.email || ''}>
                  {user?.email}
                </p>
              </div>
            </div>

            <button
              type="button"
              className="icon-btn sidebar-logout-icon"
              onClick={onLogout}
              aria-label="Logout"
              title="Logout"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
