import { NavLink, Navigate, Outlet } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';

const LINKS = [
  ['/admin', 'Overview', true],
  ['/admin/claims', 'Claims'],
  ['/admin/reports', 'Reports'],
  ['/admin/flags', 'Flags'],
  ['/admin/handovers', 'Handovers'],
  ['/admin/people', 'Restrictions'],
  ['/admin/venue', 'Venue'],
  ['/admin/audit', 'Audit log'],
];

// The server enforces admin access on every request. This only keeps other people off the screens.
export default function AdminLayout() {
  const { user, logout } = useAuth();
  if (user.role !== 'admin') return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <p className="text-xs uppercase tracking-[0.2em] text-neutral-500">Lost &amp; Found Detective · Administration</p>
        <button type="button" onClick={logout} className="text-sm underline">
          Sign out
        </button>
      </header>
      <nav aria-label="Administration" className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-b border-neutral-200 pb-3 text-sm">
        {LINKS.map(([to, label, end]) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'font-medium text-neutral-900 underline underline-offset-8' : 'text-neutral-600')}>
            {label}
          </NavLink>
        ))}
      </nav>
      <main className="py-8">
        <Outlet />
      </main>
    </div>
  );
}
