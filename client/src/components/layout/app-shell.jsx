import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from './sidebar';
import { SkipLink } from '../ui/accessibility';
import '../../styles/layout.css';

export default function AppShell({
  children,
  activeOrganizationId,
  organizations,
  onSelectOrganization,
  onLogout,
  isDarkMode,
  showTopbarSearch,
  contentWidth,
  toggleTheme
}) {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const dialog = useRef(null);
  const menuTriggerRef = useRef(null);
  const wasMenuOpenRef = useRef(false);

  useEffect(() => {
    const dialogNode = dialog.current;
    if (!dialogNode) {
      return;
    }

    if (menuOpen) {
      wasMenuOpenRef.current = true;
      if (!dialogNode.open) {
        dialogNode.showModal();
      }
    } else {
      if (dialogNode.open) {
        dialogNode.close();
      }
      if (wasMenuOpenRef.current) {
        wasMenuOpenRef.current = false;
        menuTriggerRef.current?.focus();
      }
    }
  }, [menuOpen]);

  function searchTransactions(event) {
    event.preventDefault();
    const vendor = String(new FormData(event.currentTarget).get('vendor') || '').trim();
    navigate(`/transactions${vendor ? `?vendor=${encodeURIComponent(vendor)}` : ''}`);
  }

  return (
    <div className={`app-layout ${contentWidth === 'wide' ? 'app-layout--wide' : ''}`}>
      <SkipLink targetId="main-content" />
      <div className="desktop-navigation">
        <Sidebar navLabel="Workspace navigation" />
      </div>
      <dialog
        id="mobile-navigation-dialog"
        ref={dialog}
        className="mobile-navigation"
        aria-label="Workspace navigation"
        onCancel={() => setMenuOpen(false)}
        onClose={() => setMenuOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setMenuOpen(false);
          }
        }}
      >
        <button type="button" className="mobile-nav-close" onClick={() => setMenuOpen(false)}>
          Close navigation
        </button>
        <Sidebar navLabel="Mobile workspace navigation" onNavigate={() => setMenuOpen(false)} />
      </dialog>
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuTriggerRef}
              type="button"
              className="icon-btn mobile-menu-toggle"
              aria-label="Open navigation"
              aria-haspopup="dialog"
              aria-controls="mobile-navigation-dialog"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <span aria-hidden="true">☰</span>
            </button>
            {showTopbarSearch ? (
              <form className="topbar-search" role="search" aria-label="Search transactions" onSubmit={searchTransactions}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="search"
                  name="vendor"
                  aria-label="Search transactions by vendor"
                  placeholder="Search vendors..."
                />
              </form>
            ) : (
              <div className="topbar-search-placeholder">
                Workspace controls are managed from Settings.
              </div>
            )}
          </div>
          <div className="topbar-right">
            {organizations && organizations.length > 0 && (
              <select
                aria-label="Active workspace"
                className="workspace-switcher"
                style={{ height: '40px', padding: '0 12px', borderRadius: '6px', backgroundColor: 'var(--card)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
                value={activeOrganizationId}
                onChange={(e) => onSelectOrganization && onSelectOrganization(e.target.value)}
              >
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>{org.name}</option>
                ))}
              </select>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={isDarkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-pressed={isDarkMode}
            >
              {isDarkMode ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </button>
            <button type="button" className="icon-btn" onClick={onLogout} aria-label="Sign out">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="content-wrapper">
          <div className={`content-container ${contentWidth === 'wide' ? 'content-container--wide' : ''}`}>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
