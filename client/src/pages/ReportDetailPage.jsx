import { useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { apiRequest } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { fieldErrorsFromApi } from '../auth/validation.js';
import ReportForm from '../components/ReportForm.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { FINDER_CLAIM_LABELS } from '../lib/claimText.js';
import { categoryLabel, formatWhen, KIND_LABELS, locationText, STATUS_LABELS } from '../lib/reportText.js';

export default function ReportDetailPage() {
  const { id } = useParams();
  return <ReportDetail key={id} id={id} />;
}

function ReportDetail({ id }) {
  const { user, token } = useAuth();
  const location = useLocation();
  const { data, error, loading, reload } = useApiData(`/api/reports/${id}`);
  const categories = useApiData('/api/reports/categories');

  const [saved, setSaved] = useState(null); // the latest copy after an edit or withdrawal
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [serverErrors, setServerErrors] = useState({});

  const venueId = (saved ?? data?.report)?.venue.id;
  const venue = useApiData(editing && venueId ? `/api/venues/${venueId}` : null);
  const claims = useApiData((saved ?? data?.report)?.kind === 'found' && !editing ? `/api/reports/${id}/claims` : null);
  // Only asked when there is a chat to count messages for.
  const unread = useApiData(claims.data?.claims.some((c) => c.status === 'verified') ? '/api/claims/unread' : null);

  if (user.role === 'admin') return <Navigate to="/" replace />;

  const report = saved ?? data?.report;

  async function handleSave(form) {
    setActionError('');
    setServerErrors({});
    setBusy(true);
    try {
      const result = await apiRequest(`/api/reports/${id}`, { method: 'PATCH', body: form, token });
      setSaved(result.report);
      setEditing(false);
    } catch (err) {
      const fields = fieldErrorsFromApi(err.details);
      if (Object.keys(fields).length > 0) setServerErrors(fields);
      else setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdraw() {
    setActionError('');
    setBusy(true);
    try {
      const result = await apiRequest(`/api/reports/${id}`, { method: 'DELETE', token });
      setSaved(result.report);
      setConfirming(false);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link to="/reports" className="text-sm text-neutral-600 underline">
        ← My reports
      </Link>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading report…</p>}
      {error && (
        <div role="alert" className="mt-6">
          <p className="text-neutral-800">{error.status === 404 ? 'This report could not be found.' : error.message}</p>
          {error.status !== 404 && (
            <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          {location.state?.justCreated && !saved && (
            <p role="status" className="mt-6 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
              Your report has been filed.
            </p>
          )}
          <p className="mt-6 text-xs uppercase tracking-[0.2em] text-neutral-500">
            {KIND_LABELS[report.kind]} · {report.removedByAdmin ? 'Removed by an administrator' : STATUS_LABELS[report.status]}
          </p>
          <h1 className="mt-2 font-serif text-4xl text-neutral-900">{categoryLabel(categories.data?.categories, report.category)}</h1>

          {actionError && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {actionError}
            </p>
          )}

          {editing ? (
            <div className="mt-8">
              {venue.loading && <p role="status" className="text-neutral-500">Loading…</p>}
              {venue.error && <p role="alert">{venue.error.message}</p>}
              {venue.data && categories.data && (
                <ReportForm
                  kind={report.kind}
                  initial={report}
                  categories={categories.data.categories}
                  venue={venue.data.venue}
                  submitLabel="Save changes"
                  submitting={busy}
                  serverErrors={serverErrors}
                  onSubmit={handleSave}
                  onCancel={() => {
                    setEditing(false);
                    setActionError('');
                  }}
                />
              )}
            </div>
          ) : (
            <>
              {report.imageUrl && <img src={report.imageUrl} alt="The reported item" className="mt-6 max-h-96 rounded-lg border border-neutral-200 object-contain" />}
              <dl className="mt-6 space-y-4">
                <div>
                  <dt className="text-sm text-neutral-500">Description</dt>
                  <dd className="text-neutral-900">{report.description || 'No description'}</dd>
                </div>
                <div>
                  <dt className="text-sm text-neutral-500">Where</dt>
                  <dd className="text-neutral-900">
                    {locationText(report.location)}
                    {report.venue.name && <span className="text-neutral-500"> — {report.venue.name}</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-neutral-500">{report.kind === 'found' ? 'Found' : 'Lost'}</dt>
                  <dd className="text-neutral-900">{formatWhen(report.occurredAt)}</dd>
                </div>
                {report.kind === 'found' && (
                  <div>
                    <dt className="text-sm text-neutral-500">Private details (only you can see these)</dt>
                    <dd className="text-neutral-900">{report.privateDetails || 'None added'}</dd>
                  </div>
                )}
              </dl>

              {report.kind === 'found' && (
                <section aria-label="Claims on this item" className="mt-8 border-t border-neutral-200 pt-6">
                  <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Claims on this item</h2>
                  {claims.loading && <p role="status" className="mt-3 text-sm text-neutral-500">Loading…</p>}
                  {claims.error && <p role="alert" className="mt-3 text-sm text-neutral-800">{claims.error.message}</p>}
                  {claims.data && claims.data.claims.length === 0 && <p className="mt-3 text-sm text-neutral-600">No one has claimed this item yet.</p>}
                  {claims.data && claims.data.claims.length > 0 && (
                    <ul className="mt-3 space-y-1 text-sm text-neutral-800">
                      {claims.data.claims.map((c) => (
                        <li key={c.id}>
                          {FINDER_CLAIM_LABELS[c.status]} <span className="text-neutral-500">· started {formatWhen(c.createdAt)}</span>
                          {(c.status === 'verified' || c.status === 'recovered') && (
                            <Link to={`/claims/${c.id}/chat`} className="ml-3 underline">
                              {c.status === 'verified' ? 'Open chat' : 'See the conversation'}
                              {unread.data?.unread?.[c.id] > 0 && <span className="ml-2 rounded-full bg-neutral-900 px-2 py-0.5 text-xs text-white">{unread.data.unread[c.id]} new</span>}
                            </Link>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-xs text-neutral-500">You are never shown who claimed it or what they answered.</p>
                </section>
              )}

              {report.status === 'active' && (
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <Link to={`/reports/${id}/matches`} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white">
                    See possible matches
                  </Link>
                  <button type="button" onClick={() => setEditing(true)} className="rounded-full border border-neutral-900 px-5 py-2 text-sm">
                    Edit
                  </button>
                  {!confirming && (
                    <button type="button" onClick={() => setConfirming(true)} className="rounded-full border border-neutral-900 px-5 py-2 text-sm">
                      Withdraw
                    </button>
                  )}
                  {confirming && (
                    <span className="flex items-center gap-3 text-sm">
                      Withdraw this report?
                      <button type="button" onClick={handleWithdraw} disabled={busy} className="rounded-full bg-neutral-900 px-5 py-2 text-white disabled:opacity-60">
                        Yes, withdraw
                      </button>
                      <button type="button" onClick={() => setConfirming(false)} className="underline">
                        Keep it
                      </button>
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}