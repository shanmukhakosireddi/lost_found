import { Link, useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { categoryLabel, formatWhen } from '../../lib/reportText.js';
import { LoadError, Pager } from './adminUi.jsx';

const QUEUES = [
  ['review', 'Needs review'],
  ['awaiting', 'Waiting for the claimant'],
  ['decided', 'Decided by an admin'],
];
const EMPTY = {
  review: 'No claims are waiting for review.',
  awaiting: 'No claimant is being asked for more information.',
  decided: 'No claims have been decided by an administrator yet.',
};

export default function AdminClaimsPage() {
  const [params, setParams] = useSearchParams();
  const queue = QUEUES.some(([q]) => q === params.get('queue')) ? params.get('queue') : 'review';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error, loading, reload } = useApiData(`/api/admin/claims?queue=${queue}&page=${page}`);
  const categories = useApiData('/api/reports/categories');
  const go = (next) => setParams({ queue, ...next });

  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Claims</h1>
      <div role="tablist" aria-label="Claim queues" className="mt-6 flex flex-wrap gap-2">
        {QUEUES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={queue === id}
            onClick={() => setParams({ queue: id })}
            className={`rounded-full px-4 py-1.5 text-sm ${queue === id ? 'bg-neutral-900 text-white' : 'border border-neutral-300 text-neutral-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading claims…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">{EMPTY[queue]}</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((c) => (
            <li key={c.id}>
              <Link to={`/admin/claims/${c.id}`} className="flex items-center justify-between gap-4 py-4">
                <span>
                  <span className="block text-neutral-900">
                    {c.report ? categoryLabel(categories.data?.categories, c.report.category) : 'Claim'}
                    {c.report?.description && <span className="text-neutral-500"> — {c.report.description}</span>}
                  </span>
                  <span className="text-sm text-neutral-500">
                    {c.claimantName} · {queue === 'review' ? 'waiting since' : 'updated'} {formatWhen(c.updatedAt)}
                  </span>
                </span>
                {c.ai && (
                  <span className="shrink-0 text-xs text-neutral-600">
                    AI: {c.ai.supported}/{c.ai.total} supported{c.ai.contradicted > 0 && `, ${c.ai.contradicted} contradicted`}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={(p) => go({ page: String(p) })} />}
    </>
  );
}
