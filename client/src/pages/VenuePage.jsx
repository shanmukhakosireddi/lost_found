import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApiData } from '../hooks/useApiData.js';

const TYPE_LABELS = { college: 'College', institution: 'Institution', event: 'Event' };

export default function VenuePage() {
  const { user, joinVenue } = useAuth();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApiData('/api/venues');
  const [joiningId, setJoiningId] = useState(null);
  const [joinError, setJoinError] = useState('');

  // An admin's venue is fixed by the server, so there is nothing to choose.
  if (user.role === 'admin') return <Navigate to="/" replace />;

  async function handleJoin(venueId) {
    setJoinError('');
    setJoiningId(venueId);
    try {
      await joinVenue(venueId);
      navigate('/');
    } catch (err) {
      setJoinError(err.message);
      setJoiningId(null);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs uppercase tracking-[0.2em] text-neutral-500">Lost &amp; Found Detective</p>
      <h1 className="mt-3 font-serif text-4xl text-neutral-900">Choose your venue</h1>
      <p className="mt-2 text-neutral-600">Reports and matches stay within the campus or event you join.</p>

      {joinError && (
        <p role="alert" className="mt-6 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
          {joinError}
        </p>
      )}

      <div className="mt-8">
        {loading && <p role="status" className="text-neutral-500">Loading venues…</p>}

        {error && (
          <div role="alert">
            <p className="text-neutral-800">{error.message}</p>
            <button type="button" onClick={reload} className="mt-4 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          </div>
        )}

        {data && data.venues.length === 0 && (
          <p className="text-neutral-600">No venues are available yet. Ask your administrator to set one up.</p>
        )}

        {data && data.venues.length > 0 && (
          <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
            {data.venues.map((venue) => (
              <li key={venue.id} className="flex items-center justify-between gap-4 py-5">
                <div>
                  <p className="font-serif text-xl text-neutral-900">{venue.name}</p>
                  <p className="text-sm text-neutral-500">{TYPE_LABELS[venue.type] || venue.type}</p>
                  {venue.description && <p className="mt-1 text-sm text-neutral-600">{venue.description}</p>}
                </div>
                <button
                  type="button"
                  disabled={joiningId !== null}
                  onClick={() => handleJoin(venue.id)}
                  aria-label={`Join ${venue.name}`}
                  className="shrink-0 rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60"
                >
                  {user.venueId === venue.id ? 'Current' : joiningId === venue.id ? 'Joining…' : 'Join'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}