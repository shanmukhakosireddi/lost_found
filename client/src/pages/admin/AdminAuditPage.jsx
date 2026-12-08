import { useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { formatWhen } from '../../lib/reportText.js';
import { AUDIT_ACTIONS, LoadError, Pager } from './adminUi.jsx';

export default function AdminAuditPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error, loading, reload } = useApiData(`/api/admin/audit?page=${page}`);
  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Audit log</h1>
      <p className="mt-2 text-sm text-neutral-600">Every administrator action at this venue. Entries cannot be edited or deleted.</p>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">No administrator actions have been recorded yet.</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((e) => (
            <li key={e.id} className="py-3">
              <p className="text-neutral-900">{AUDIT_ACTIONS[e.action] ?? e.action}</p>
              <p className="text-sm text-neutral-500">
                {e.admin} · {formatWhen(e.at)}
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
