import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApiData } from '../hooks/useApiData.js';

// Landing page for signed-in users: report shortcuts and a summary of their venue.
export default function HomePage() {
  const { user, logout } = useAuth();
  const { data, error, loading, reload } = useApiData(user.venueId ? `/api/venues/${user.venueId}` : null);
  const venue = data?.venue;

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs uppercase tracking-[0.2em] text-neutral-500">Lost &amp; Found Detective</p>
      <h1 className="mt-3 font-serif text-4xl text-neutral-900">Hello, {user.name}</h1>
      <p className="mt-2 text-neutral-600">
        Signed in as {user.email} ({user.role}).
      </p>

      {user.role === 'admin' && (
        <Link to="/admin" className="mt-8 inline-block rounded-full bg-neutral-900 px-5 py-2.5 text-sm text-white">
          Open the admin dashboard
        </Link>
      )}
      {user.role === 'system_admin' && (
        <Link to="/system" className="mt-8 inline-block rounded-full bg-neutral-900 px-5 py-2.5 text-sm text-white">
          Open system administration
        </Link>
      )}
      {user.role === 'user' && (
        <nav aria-label="Reports" className="mt-8 flex flex-wrap gap-3">
          <Link to="/reports/new?kind=lost" className="rounded-full bg-neutral-900 px-5 py-2.5 text-sm text-white">
            Report a lost item
          </Link>
          <Link to="/reports/new?kind=found" className="rounded-full bg-neutral-900 px-5 py-2.5 text-sm text-white">
            Report a found item
          </Link>
          <Link to="/reports" className="rounded-full border border-neutral-900 px-5 py-2.5 text-sm">
            My reports
          </Link>
          <Link to="/claims" className="rounded-full border border-neutral-900 px-5 py-2.5 text-sm">
            My claims
          </Link>
        </nav>
      )}
      {user.role !== 'system_admin' && (
      <section aria-label="Your venue" className="mt-10 border-t border-neutral-200 pt-6">
        <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Your venue</h2>
        {loading && <p role="status" className="mt-3 text-neutral-500">Loading venue…</p>}
        {error && (
          <div role="alert" className="mt-3">
            <p className="text-neutral-800">{error.message}</p>
            <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          </div>
        )}
        {venue && (
          <>
            <p className="mt-3 font-serif text-2xl text-neutral-900">{venue.name}</p>
            {venue.areas.length === 0 ? (
              <p className="mt-2 text-neutral-600">No areas have been set up for this venue yet.</p>
            ) : (
              <ul className="mt-3 space-y-1 text-neutral-700">
                {venue.areas.map((area) => (
                  <li key={area.id}>
                    {area.name}
                    {area.zones.length > 0 && (
                      <span className="text-neutral-500"> — {area.zones.map((z) => z.name).join(', ')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {user.role === 'user' && (
          <Link to="/venue" className="mt-4 inline-block text-sm font-medium text-neutral-900 underline">
            Change venue
          </Link>
        )}
      </section>
      )}

      <button type="button" onClick={logout} className="mt-10 rounded-full border border-neutral-900 px-5 py-2 text-sm">
        Sign out
      </button>
    </main>
  );
}