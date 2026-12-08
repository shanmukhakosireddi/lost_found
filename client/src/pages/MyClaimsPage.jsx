import { Link, Navigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { CLAIM_STATUS_LABELS } from '../lib/claimText.js';
import { categoryLabel, formatWhen } from '../lib/reportText.js';

export default function MyClaimsPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useApiData('/api/claims/mine');
  const categories = useApiData('/api/reports/categories');
  const unread = useApiData(data?.claims.some((c) => c.status === 'verified') ? '/api/claims/unread' : null);
  if (user.role === 'admin') return <Navigate to="/" replace />;

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link to="/" className="text-sm text-neutral-600 underline">
        ← Home
      </Link>
      <h1 className="mt-4 font-serif text-4xl text-neutral-900">My claims</h1>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading claims…</p>}
      {error && (
        <div role="alert" className="mt-6">
          <p className="text-neutral-800">{error.message}</p>
          <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
            Try again
          </button>
        </div>
      )}
      {data && data.claims.length === 0 && (
        <div className="mt-8 rounded-lg border border-neutral-200 p-6">
          <p className="text-neutral-900">You have not claimed anything yet.</p>
          <p className="mt-1 text-sm text-neutral-600">Open one of your lost reports and choose “See possible matches” to claim an item.</p>
          <Link to="/reports" className="mt-3 inline-block text-sm underline">
            My reports
          </Link>
        </div>
      )}
      {data && data.claims.length > 0 && (
        <ul className="mt-8 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.claims.map((c) => (
            <li key={c.id}>
              <Link to={`/claims/${c.id}`} className="flex items-center justify-between gap-4 py-4">
                <span>
                  <span className="block text-neutral-900">
                    {c.report ? categoryLabel(categories.data?.categories, c.report.category) : 'Claim'}
                    {c.report?.description && <span className="text-neutral-500"> — {c.report.description}</span>}
                  </span>
                  <span className="text-sm text-neutral-500">Started {formatWhen(c.createdAt)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {unread.data?.unread?.[c.id] > 0 && <span className="rounded-full bg-neutral-900 px-2 py-0.5 text-xs text-white">{unread.data.unread[c.id]} new</span>}
                  <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs text-neutral-700">{CLAIM_STATUS_LABELS[c.status]}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
