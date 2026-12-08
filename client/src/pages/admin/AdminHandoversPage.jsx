import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { categoryLabel, formatWhen } from '../../lib/reportText.js';
import { LoadError, Pager, ReasonForm, useAdminAction } from './adminUi.jsx';

export default function AdminHandoversPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error, loading, reload } = useApiData(`/api/admin/handovers?page=${page}`);
  const categories = useApiData('/api/reports/categories');
  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Handovers not finished</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Claims were verified, but the item was not confirmed as handed over after the waiting period. You can mark it recovered if you know it was returned, or put the item back on the board.
      </p>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">No handovers are waiting too long.</p>}
      {data && data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.items.map((h) => (
            <HandoverRow key={h.id} item={h} categories={categories.data?.categories} onChanged={reload} />
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={(p) => setParams({ page: String(p) })} />}
    </>
  );
}

function HandoverRow({ item: h, categories, onChanged }) {
  const [mode, setMode] = useState(null); // 'recovered' | 'reopen'
  const { run, busy, error, clearError } = useAdminAction();
  return (
    <li className="py-4">
      <p className="text-neutral-900">
        {h.report ? categoryLabel(categories, h.report.category) : 'Item'}
        {h.report?.description && <span className="text-neutral-500"> — {h.report.description}</span>}
      </p>
      <p className="text-sm text-neutral-500">
        Finder {h.finderName} ({h.finderConfirmed ? 'confirmed' : 'not confirmed'}) · Owner {h.claimantName} ({h.claimantConfirmed ? 'confirmed' : 'not confirmed'}) · waiting {h.daysWaiting} days since {formatWhen(h.verifiedAt)}
      </p>
      {!mode && (
        <div className="mt-2 flex gap-5 text-sm">
          <button type="button" onClick={() => setMode('recovered')} className="underline">
            Mark as recovered
          </button>
          <button type="button" onClick={() => setMode('reopen')} className="underline">
            Put the item back on the board
          </button>
        </div>
      )}
      {mode && (
        <ReasonForm
          label={mode === 'recovered' ? 'How do you know it was returned? Both items will be marked recovered.' : 'Why reopen? Both items return to active and the chat closes.'}
          confirmLabel={mode === 'recovered' ? 'Mark as recovered' : 'Reopen the item'}
          busy={busy}
          error={error}
          onCancel={() => {
            clearError();
            setMode(null);
          }}
          onSubmit={async (note) => {
            const result = await run(`/claims/${h.id}/handover`, { method: 'POST', body: { action: mode, note } });
            if (result) onChanged();
          }}
        />
      )}
    </li>
  );
}
