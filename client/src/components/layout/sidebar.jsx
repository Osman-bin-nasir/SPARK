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

export default function Sidebar({ onNavigate }) {
  const linkClass = ({ isActive }) =>
    `sidebar-link ${isActive ? 'is-active' : ''}`;

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-brand">SPARK</div>
      </div>
      <nav className="sidebar-nav" aria-label="Workspace pages" onClick={event => {
        if (event.target.closest('a')) onNavigate?.();
      }}>
        {NAV_ITEMS.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={linkClass}
            onMouseEnter={() => prefetchRoute(to)}
            onFocus={() => prefetchRoute(to)}
          >
            {label}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
