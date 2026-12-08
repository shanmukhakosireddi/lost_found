import { useState } from 'react';
import { apiRequest } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';

export const FLAG_REASONS = {
  not_an_item: 'Not a real item',
  inappropriate: 'Inappropriate content',
  spam_or_fake: 'Spam or fake',
  personal_information: 'Shows personal information',
  other: 'Something else',
};

export const AUDIT_ACTIONS = {
  claim_approved: 'Approved a claim',
  claim_rejected: 'Rejected a claim',
  claim_info_requested: 'Asked a claimant for more information',
  handover_marked_recovered: 'Marked a handover as recovered',
  handover_reopened: 'Reopened an item after a failed handover',
  claim_closed_unavailable: 'Closed a claim (item no longer available)',
  report_taken_down: 'Took down a report',
  flag_dismissed: 'Dismissed a flag',
  flag_actioned: 'Marked a flag as actioned',
  user_restricted: 'Restricted a user',
  restriction_lifted: 'Lifted a restriction',
  venue_updated: 'Updated the venue',
  area_added: 'Added an area',
  area_updated: 'Updated an area',
  area_archived: 'Archived an area',
  zone_added: 'Added a zone',
  zone_updated: 'Updated a zone',
  zone_archived: 'Archived a zone',
};

export const FACT_LABELS = { supported: 'Supported', contradicted: 'Contradicted', not_addressed: 'Not addressed' };

export function LoadError({ error, reload }) {
  return (
    <div role="alert" className="mt-6">
      <p className="text-neutral-800">{error.status === 404 ? 'This could not be found.' : error.message}</p>
      {error.status !== 404 && (
        <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
          Try again
        </button>
      )}
    </div>
  );
}

export function Pager({ page, hasMore, onPage }) {
  if (page === 1 && !hasMore) return null;
  return (
    <nav aria-label="Pages" className="mt-6 flex items-center gap-4 text-sm">
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className="underline disabled:opacity-40 disabled:no-underline">
        ← Newer
      </button>
      <span className="text-neutral-500">Page {page}</span>
      <button type="button" disabled={!hasMore} onClick={() => onPage(page + 1)} className="underline disabled:opacity-40 disabled:no-underline">
        Older →
      </button>
    </nav>
  );
}

// Runs one admin request and keeps its busy and error state.
export function useAdminAction() {
  const { token } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(path, options = {}) {
    setError('');
    setBusy(true);
    try {
      return await apiRequest(`/api/admin${path}`, { ...options, token });
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, clearError: () => setError('') };
}

// A small form that asks for a written reason before an action that cannot be silently undone.
export function ReasonForm({ label, confirmLabel, busy, error, onSubmit, onCancel, max = 500 }) {
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const id = `reason-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (reason.trim()) onSubmit(reason.trim());
      }}
      className="mt-3 space-y-2"
    >
      <label htmlFor={id} className="block text-sm text-neutral-800">
        {label}
      </label>
      <textarea
        id={id}
        value={reason}
        maxLength={max}
        rows={2}
        onChange={(e) => setReason(e.target.value)}
        aria-invalid={touched && !reason.trim()}
        className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
      />
      {touched && !reason.trim() && <p className="text-sm text-red-700">Please write a reason</p>}
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60">
          {busy ? 'Working…' : confirmLabel}
        </button>
        <button type="button" onClick={onCancel} className="text-sm underline">
          Cancel
        </button>
      </div>
    </form>
  );
}

// "Restrict this person" with a written reason. Only offered for people in this venue.
export function RestrictButton({ userId, name, onDone }) {
  const { run, busy, error, clearError } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  if (done) return <span className="text-sm text-neutral-600">{name} is restricted.</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm underline">
        Restrict {name}
      </button>
    );
  }
  return (
    <ReasonForm
      label={`Why restrict ${name}? They will not be able to file reports, claims or flags here.`}
      confirmLabel="Restrict"
      busy={busy}
      error={error}
      max={300}
      onCancel={() => {
        clearError();
        setOpen(false);
      }}
      onSubmit={async (reason) => {
        const result = await run(`/users/${userId}/restriction`, { method: 'POST', body: { reason } });
        if (result) {
          setDone(true);
          onDone?.();
        }
      }}
    />
  );
}
