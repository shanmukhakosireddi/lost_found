import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { categoryLabel, formatWhen, KIND_LABELS, locationText, STATUS_LABELS } from '../lib/reportText.js';

const KIND_FILTERS = [['', 'All'], ['lost', 'Lost'], ['found', 'Found']];
const STATUS_FILTERS = [['active', 'Active'], ['closed', 'Withdrawn'], ['', 'All statuses']];

export default function MyReportsPage() {
  const { user } = useAuth();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('active');
  const [page, setPage] = useState(1);

  const query = new URLSearchParams({ page: String(page) });
  if (kind) query.set('kind', kind);
  if (status) query.set('status', status);
  const reports = useApiData(`/api/reports/mine?${query}`);
  const categories = useApiData('/api/reports/categories');

  if (user.role === 'admin') return <Navigate to="/" replace />;

  const data = reports.data;
  const changeKind = (value) => {
    setKind(value);
    setPage(1);
  };
  const changeStatus = (value) => {
    setStatus(value);
    setPage(1);
  };

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link to="/" className="text-sm text-neutral-600 underline">
        ← Home
      </Link>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-4xl text-neutral-900">My reports</h1>
        <Link to="/reports/new" className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white">
          New report
        </Link>
      </div>

      <div className="mt-6 flex flex-wrap gap-6 text-sm">
        <div role="group" aria-label="Filter by type" className="flex gap-2">
          {KIND_FILTERS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={kind === value}
              onClick={() => changeKind(value)}
              className={`rounded-full border border-neutral-900 px-4 py-1.5 ${kind === value ? 'bg-neutral-900 text-white' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Filter by status" className="flex gap-2">
          {STATUS_FILTERS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={status === value}
              onClick={() => changeStatus(value)}
              className={`rounded-full border border-neutral-900 px-4 py-1.5 ${status === value ? 'bg-neutral-900 text-white' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8">
        {reports.loading && <p role="status" className="text-neutral-500">Loading your reports…</p>}
        {reports.error && (
          <div role="alert">
            <p className="text-neutral-800">{reports.error.message}</p>
            <button type="button" onClick={reports.reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          </div>
        )}

        {data && data.reports.length === 0 && (
          <p className="text-neutral-600">
            {kind || status !== 'active' ? 'No reports match these filters.' : 'You have not filed any reports yet.'}
          </p>
        )}

        {data && data.reports.length > 0 && (
          <>
            <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
              {data.reports.map((r) => (
                <li key={r.id}>
                  <Link to={`/reports/${r.id}`} className="flex gap-4 py-5">
                    {r.imageUrl ? (
                      <img src={r.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
                    ) : (
                      <div aria-hidden="true" className="h-20 w-20 shrink-0 rounded-lg bg-neutral-200" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs uppercase tracking-[0.15em] text-neutral-500">
                        {KIND_LABELS[r.kind]} · {STATUS_LABELS[r.status]}
                      </p>
                      <p className="mt-1 font-serif text-xl text-neutral-900">{categoryLabel(categories.data?.categories, r.category)}</p>
                      <p className="truncate text-neutral-700">{r.description || 'No description'}</p>
                      <p className="text-sm text-neutral-500">
                        {locationText(r.location)} · {formatWhen(r.occurredAt)}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex items-center justify-between text-sm">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-full border border-neutral-900 px-4 py-1.5 disabled:opacity-40">
                Previous
              </button>
              <span className="text-neutral-500">
                Page {data.page} · {data.total} report{data.total === 1 ? '' : 's'}
              </span>
              <button type="button" disabled={!data.hasMore} onClick={() => setPage((p) => p + 1)} className="rounded-full border border-neutral-900 px-4 py-1.5 disabled:opacity-40">
                Next
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}