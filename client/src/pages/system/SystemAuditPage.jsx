import { useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { formatWhen } from '../../lib/reportText.js';
import { LoadError, Pager } from '../admin/adminUi.jsx';
import { SYSTEM_ACTIONS } from './systemUi.jsx';

export default function SystemAuditPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error, loading, reload } = useApiData(`/api/system/audit?page=${page}`);
  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Audit log</h1>
      <p className="mt-2 text-sm text-neutral-600">Every system administrator action. Entries cannot be edited or deleted, and never contain passwords.</p>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">Nothing has been recorded yet.</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((e) => (
            <li key={e.id} className="py-3">
              <p className="text-neutral-900">
                {SYSTEM_ACTIONS[e.action] ?? e.action}: {e.target}
              </p>
              <p className="text-sm text-neutral-500">
                {e.actor} · {formatWhen(e.at)}
              </p>
              {e.note && <p className="mt-1 text-sm text-neutral-700">{e.note}</p>}
            </li>
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={(p) => setParams({ page: String(p) })} />}
    </>
  );
}
