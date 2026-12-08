import { useApiData } from '../../hooks/useApiData.js';
import { formatWhen } from '../../lib/reportText.js';
import { LoadError, useAdminAction } from './adminUi.jsx';

export default function AdminPeoplePage() {
  const { data, error, loading, reload } = useApiData('/api/admin/restrictions');
  const { run, busy, error: actionError } = useAdminAction();

  async function lift(userId) {
    if (await run(`/users/${userId}/restriction`, { method: 'DELETE' })) reload();
  }

  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Restricted people</h1>
      <p className="mt-2 text-sm text-neutral-600">
        A restricted person can still sign in and see their own items, but cannot file reports, claims or flags at this venue. To restrict someone, open one of their claims or reports.
      </p>
      {actionError && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
          {actionError}
        </p>
      )}
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.restrictions.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">Nobody is restricted at this venue.</p>}
      {data && data.restrictions.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.restrictions.map((p) => (
            <li key={p.userId} className="flex items-center justify-between gap-4 py-4">
              <span>
                <span className="block text-neutral-900">{p.name}</span>
                <span className="text-sm text-neutral-500">
                  {p.reason} · since {formatWhen(p.at)}
                </span>
              </span>
              <button type="button" disabled={busy} onClick={() => lift(p.userId)} className="shrink-0 rounded-full border border-neutral-900 px-4 py-1.5 text-sm disabled:opacity-60">
                Lift restriction
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
