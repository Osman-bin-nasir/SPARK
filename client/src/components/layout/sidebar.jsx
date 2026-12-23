import { NavLink } from 'react-router-dom';
import { prefetchRoute } from '../../app/route-loaders';

const NAV_SECTIONS = [
  {
    id: 'core',
    title: 'Core',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
      { to: '/transactions', label: 'Transactions', icon: 'transactions' },
      { to: '/approvals', label: 'Approvals', icon: 'approvals' }
    ]
  },
  {
    id: 'intelligence',
    title: 'Intelligence',
    items: [
      { to: '/analytics', label: 'Analytics', icon: 'analytics' },
      { to: '/insights', label: 'AI Insights', icon: 'insights' },
      { to: '/finance', label: 'Finance', icon: 'finance' }
    ]
  },
  {
    id: 'workspace',
    title: 'Workspace',
    items: [
      { to: '/team', label: 'Team', icon: 'team' },
      { to: '/integrations', label: 'Integrations', icon: 'integrations' },
      { to: '/settings', label: 'Settings', icon: 'settings' }
    ]
  }
];

function NavIcon({ name }) {
  const common = {
    width: 17,
    height: 17,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    className: 'sidebar-link-icon'
  };

  switch (name) {
    case 'dashboard':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7" height="9" rx="1.5" />
          <rect x="14" y="3" width="7" height="5" rx="1.5" />
          <rect x="14" y="12" width="7" height="9" rx="1.5" />
          <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
      );
    case 'transactions':
      return (
        <svg {...common}>
          <path d="M4 6h16M4 12h16M4 18h10" />
          <circle cx="19" cy="18" r="2" />
        </svg>
      );
    case 'approvals':
      return (
        <svg {...common}>
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case 'analytics':
      return (
        <svg {...common}>
          <path d="M3 3v18h18" />
          <path d="M7 15l4-4 3 3 6-7" />
        </svg>
      );
    case 'insights':
      return (
        <svg {...common}>
          <path d="M12 3l2.2 5.4L20 10.5l-5.8 2.1L12 18l-2.2-5.4L4 10.5l5.8-2.1L12 3z" />
          <path d="M19 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
        </svg>
      );
    case 'finance':
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20" />
          <path d="M6 15h4" />
        </svg>
      );
    case 'team':
      return (
        <svg {...common}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case 'integrations':
      return (
        <svg {...common}>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      );
    case 'settings':
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
  }
}

function getUserInitials(name, email) {
  const source = String(name || email || 'SP').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatRoleLabel(role) {
  if (!role) return 'Member';
  return String(role)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function Sidebar({
  onNavigate,
  navLabel = 'Workspace navigation',
  user,
  activeOrganizationId
}) {
  const linkClass = ({ isActive }) =>
    `sidebar-link ${isActive ? 'is-active' : ''}`;

  const activeOrg = user?.organizations?.find((org) => org.id === activeOrganizationId)
    || user?.organizations?.[0]
    || null;
  const displayName = user?.name || user?.email?.split('@')[0] || 'Workspace User';
  const roleLabel = formatRoleLabel(activeOrg?.role);
  const initials = getUserInitials(user?.name, user?.email);

  return (
    <aside className="sidebar" aria-label={navLabel}>
      <div className="sidebar-header">
        <div className="sidebar-brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" focusable="false">
            <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
          </svg>
        </div>
        <div className="sidebar-brand-copy">
          <div className="sidebar-brand">SPARK</div>
          <span className="sidebar-brand-tag">Finance OS</span>
        </div>
      </div>

      <nav
        className="sidebar-nav"
        aria-label={navLabel}
        onClick={(event) => {
          if (event.target.closest('a')) onNavigate?.();
        }}
      >
        {NAV_SECTIONS.map((section) => (
          <div key={section.id} className="sidebar-section">
            <div className="sidebar-section-label">{section.title}</div>
            <ul className="sidebar-nav-list">
              {section.items.map(({ to, label, icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={linkClass}
                    onMouseEnter={() => prefetchRoute(to)}
                    onFocus={() => prefetchRoute(to)}
                  >
                    <NavIcon name={icon} />
                    <span>{label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {user && (
        <div className="sidebar-footer">
          <div className="sidebar-user-card">
            <div className="sidebar-user-avatar" aria-hidden="true">{initials}</div>
            <div className="sidebar-user-meta">
              <strong className="sidebar-user-name">{displayName}</strong>
              <span className="sidebar-user-role">{roleLabel}</span>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
