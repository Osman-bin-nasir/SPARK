import { NavLink } from 'react-router-dom';
import { prefetchRoute } from '../../app/route-loaders';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/approvals', label: 'Approvals' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/insights', label: 'AI Insights' },
  { to: '/finance', label: 'Finance' },
  { to: '/team', label: 'Team' },
  { to: '/integrations', label: 'Integrations' },
  { to: '/settings', label: 'Settings' },
];

export default function Sidebar({ onNavigate, navLabel = 'Workspace navigation' }) {
  const linkClass = ({ isActive }) =>
    `sidebar-link ${isActive ? 'is-active' : ''}`;

  return (
    <aside className="sidebar" aria-label={navLabel}>
      <div className="sidebar-header">
        <div className="sidebar-brand">SPARK</div>
      </div>
      <nav
        className="sidebar-nav"
        aria-label={navLabel}
        onClick={(event) => {
          if (event.target.closest('a')) onNavigate?.();
        }}
      >
        <ul className="sidebar-nav-list">
          {NAV_ITEMS.map(({ to, label }) => (
            <li key={to}>
              <NavLink
                to={to}
                className={linkClass}
                onMouseEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
              >
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
