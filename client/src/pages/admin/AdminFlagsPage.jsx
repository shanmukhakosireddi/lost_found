import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { categoryLabel, formatWhen } from '../../lib/reportText.js';
import { FLAG_REASONS, LoadError, Pager, useAdminAction } from './adminUi.jsx';

const TABS = [['open', 'Open'], ['dismissed', 'Dismissed'], ['actioned', 'Actioned']];

export default function AdminFlagsPage() {
  const [params, setParams] = useSearchParams();
  const status = TABS.some(([s]) => s === params.get('status')) ? params.get('status') : 'open';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error, loading, reload } = useApiData(`/api/admin/flags?status=${status}&page=${page}`);
  const categories = useApiData('/api/reports/categories');

  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Flagged reports</h1>
      <p className="mt-2 text-sm text-neutral-600">Users can flag a report they think is wrong. A flag is a prompt to look, not proof.</p>
      <div role="tablist" aria-label="Flag status" className="mt-6 flex gap-2">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={status === id}
            onClick={() => setParams({ status: id })}
            className={`rounded-full px-4 py-1.5 text-sm ${status === id ? 'bg-neutral-900 text-white' : 'border border-neutral-300 text-neutral-700'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading flags…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">{status === 'open' ? 'No flags need attention.' : 'Nothing here yet.'}</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((f) => (
            <FlagRow key={f.id} flag={f} categories={categories.data?.categories} canResolve={status === 'open'} onChanged={reload} />
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={(p) => setParams({ status, page: String(p) })} />}
    </>
  );
}

function FlagRow({ flag, categories, canResolve, onChanged }) {
  const { run, busy, error } = useAdminAction();
  const [note, setNote] = useState('');
  const r = flag.report;
  async function resolve(outcome) {
    const result = await run(`/flags/${flag.id}/resolve`, { method: 'POST', body: { outcome, ...(note.trim() && { note: note.trim() }) } });
    if (result) onChanged();
  }
  return (
    <li className="py-4">
      <p className="text-neutral-900">{FLAG_REASONS[flag.reason]}</p>
      <p className="text-sm text-neutral-500">
        Flagged by {flag.by} · {formatWhen(flag.createdAt)}
        {flag.note && ` · “${flag.note}”`}
      </p>
      {r && (
        <p className="mt-2 text-sm text-neutral-700">
          {r.kind === 'lost' ? 'Lost' : 'Found'} · {categoryLabel(categories, r.category)}
          {r.description && ` — ${r.description}`} · by {r.owner.name} ({r.status})
        </p>
      )}
      {flag.resolutionNote && <p className="mt-1 text-sm text-neutral-600">Note: {flag.resolutionNote}</p>}
      {canResolve && (
        <div className="mt-3 space-y-2">
          <label className="block text-sm text-neutral-800">
            Note (optional)
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-800">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button type="button" disabled={busy} onClick={() => resolve('dismissed')} className="rounded-full border border-neutral-900 px-5 py-2 text-sm disabled:opacity-60">
              Dismiss
            </button>
            <button type="button" disabled={busy} onClick={() => resolve('actioned')} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60">
              Mark as dealt with
            </button>
          </div>
          <p className="text-xs text-neutral-500">To remove the report itself, use Take down on the Reports page.</p>
        </div>
      )}
    </li>
  );
}
