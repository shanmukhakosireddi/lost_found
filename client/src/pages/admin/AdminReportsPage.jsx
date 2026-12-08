import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { categoryLabel, formatWhen } from '../../lib/reportText.js';
import { LoadError, Pager, ReasonForm, RestrictButton, useAdminAction } from './adminUi.jsx';

const KINDS = [['', 'Lost and found'], ['lost', 'Lost'], ['found', 'Found']];
const STATUSES = [['', 'Any status'], ['active', 'Active'], ['claimed', 'Claimed'], ['recovered', 'Recovered'], ['closed', 'Closed']];

export default function AdminReportsPage() {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || '';
  const status = params.get('status') || '';
  const flagged = params.get('flagged') === 'true';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = new URLSearchParams({ page: String(page), ...(kind && { kind }), ...(status && { status }), ...(flagged && { flagged: 'true' }) });
  const { data, error, loading, reload } = useApiData(`/api/admin/reports?${query}`);
  const categories = useApiData('/api/reports/categories');
  const change = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    setParams(next);
  };

  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Reports</h1>
      <div className="mt-6 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-neutral-600">Type</span>
          <select value={kind} onChange={(e) => change('kind', e.target.value)} className="rounded-lg border border-neutral-300 px-2 py-1.5">
            {KINDS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-neutral-600">Status</span>
          <select value={status} onChange={(e) => change('status', e.target.value)} className="rounded-lg border border-neutral-300 px-2 py-1.5">
            {STATUSES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={flagged} onChange={(e) => change('flagged', e.target.checked ? 'true' : '')} />
          <span>Only flagged</span>
        </label>
      </div>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading reports…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">No reports match these filters.</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((r) => (
            <ReportRow key={r.id} report={r} categories={categories.data?.categories} onChanged={reload} />
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={(p) => setParams(new URLSearchParams({ ...Object.fromEntries(params), page: String(p) }))} />}
    </>
  );
}

function ReportRow({ report: r, categories, onChanged }) {
  const [mode, setMode] = useState(null);
  const takedown = useAdminAction();
  const where = [r.location.areaName, r.location.zoneName].filter(Boolean).join(', ') || 'Location not given';
  return (
    <li className="py-4">
      <div className="flex gap-4">
        {r.imageUrl && <img src={r.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded object-cover" />}
        <div className="min-w-0 flex-1">
          <p className="text-neutral-900">
            {r.kind === 'lost' ? 'Lost' : 'Found'} · {categoryLabel(categories, r.category)}
            {r.description && <span className="text-neutral-500"> — {r.description}</span>}
          </p>
          <p className="text-sm text-neutral-500">
            {r.owner.name} · {where} · {formatWhen(r.occurredAt)}
          </p>
          <p className="mt-1 text-xs text-neutral-600">
            {r.status}
            {r.removedByAdmin && ' (taken down by an administrator)'}
            {r.openFlags > 0 && ` · ${r.openFlags} open flag${r.openFlags > 1 ? 's' : ''}`}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {r.status === 'active' && !mode && (
              <button type="button" onClick={() => setMode('takedown')} className="underline">
                Take down
              </button>
            )}
            {!mode && <RestrictButton userId={r.owner.id} name={r.owner.name} />}
          </div>
          {mode === 'takedown' && (
            <ReasonForm
              label="Why take this report down? Open claims on it will be closed. The owner is told it was removed, not why."
              confirmLabel="Take down"
              busy={takedown.busy}
              error={takedown.error}
              onCancel={() => {
                takedown.clearError();
                setMode(null);
              }}
              onSubmit={async (reason) => {
                const result = await takedown.run(`/reports/${r.id}/takedown`, { method: 'POST', body: { reason } });
                if (result) {
                  setMode(null);
                  onChanged();
                }
              }}
            />
          )}
        </div>
      </div>
    </li>
  );
}
