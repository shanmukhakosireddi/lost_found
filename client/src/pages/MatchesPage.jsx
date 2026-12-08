import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { apiRequest } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PhotoGallery from '../components/PhotoGallery.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { categoryLabel, formatWhen } from '../lib/reportText.js';

const LABELS = { strong: 'Strong match', possible: 'Possible match', weak: 'Weak match' };
const LABEL_STYLES = {
  strong: 'bg-emerald-50 text-emerald-900',
  possible: 'bg-amber-50 text-amber-900',
  weak: 'bg-neutral-100 text-neutral-700',
};
const SIGNAL_NAMES = { image: 'Photo', location: 'Location', text: 'Description' };

export default function MatchesPage() {
  const { id } = useParams();
  return <Matches key={id} id={id} />;
}

function Matches({ id }) {
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApiData(`/api/reports/${id}/matches`);
  const categories = useApiData('/api/reports/categories');
  const [claiming, setClaiming] = useState(null); // id of the found report being claimed
  const [claimError, setClaimError] = useState('');

  if (user.role === 'admin') return <Navigate to="/" replace />;

  const matches = data?.matches ?? [];
  const meta = data?.meta;

  async function claim(foundReportId) {
    setClaimError('');
    setClaiming(foundReportId);
    try {
      const result = await apiRequest('/api/claims', { method: 'POST', body: { foundReportId, lostReportId: id }, token });
      navigate(`/claims/${result.claim.id}`);
    } catch (err) {
      setClaimError(err.message);
      setClaiming(null);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link to={`/reports/${id}`} className="text-sm text-neutral-600 underline">
        ← Back to your report
      </Link>
      <h1 className="mt-6 font-serif text-4xl text-neutral-900">Possible matches</h1>
      <p className="mt-2 text-neutral-600">
        Ranked by how well photo, location and description fit. These are suggestions, not confirmations.
      </p>

      {loading && (
        <p role="status" className="mt-8 text-neutral-500">
          Looking for matches… the first search after a quiet period can take up to a minute.
        </p>
      )}

      {error && (
        <div role="alert" className="mt-8">
          <p className="text-neutral-800">
            {error.status === 404 ? 'This report could not be found.' : error.message}
          </p>
          {error.status !== 404 && error.status !== 409 && (
            <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          )}
        </div>
      )}

      {data && (
        <>
          {!meta.yourReportAnalysed && (
            <p role="status" className="mt-6 rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
              We could not analyse your report&apos;s photo and description yet, so these results rely on location and timing
              only.{' '}
              <button type="button" onClick={reload} className="underline">
                Try again
              </button>
            </p>
          )}
          {meta.stillAnalysing > 0 && (
            <p role="status" className="mt-6 rounded-lg bg-neutral-100 px-3.5 py-2.5 text-sm text-neutral-700">
              {meta.stillAnalysing === 1 ? '1 recent report is' : `${meta.stillAnalysing} recent reports are`} still being analysed.{' '}
              <button type="button" onClick={reload} className="underline">
                Refresh
              </button>{' '}
              in a minute for better results.
            </p>
          )}

          {claimError && (
            <p role="alert" className="mt-6 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {claimError}{' '}
              <Link to="/claims" className="underline">
                See your claims
              </Link>
            </p>
          )}

          {matches.length === 0 ? (
            <div className="mt-10 rounded-lg border border-neutral-200 p-6">
              <p className="text-neutral-900">No likely matches yet.</p>
              <p className="mt-1 text-sm text-neutral-600">
                {meta.considered === 0
                  ? 'Nobody has filed a matching report of the same kind of item at your venue so far.'
                  : 'The reports filed so far do not look close enough to yours.'}{' '}
                Check back later: new reports are compared when you open this page.
              </p>
            </div>
          ) : (
            <ol className="mt-8 space-y-6">
              {matches.map((m) => (
                <MatchCard key={m.report.id} match={m} categories={categories.data?.categories} canClaim={meta.kind === 'lost'} claiming={claiming === m.report.id} busy={claiming !== null} onClaim={claim} />
              ))}
            </ol>
          )}
        </>
      )}
    </main>
  );
}

function MatchCard({ match, categories, canClaim, claiming, busy, onClaim }) {
  const { report } = match;
  const where = [report.areaName, report.zoneName].filter(Boolean).join(', ') || 'Location not given';
  return (
    <li className="overflow-hidden rounded-lg border border-neutral-200">
      <div className="flex flex-col sm:flex-row">
        {report.imageUrls?.length ? (
          <PhotoGallery
            urls={report.imageUrls}
            alt={`${report.kind === 'found' ? 'Found' : 'Lost'} item`}
            mainClassName="h-48 w-full object-cover sm:h-56"
            className="w-full p-0 sm:w-56 sm:shrink-0"
          />
        ) : (
          <div className="flex h-48 w-full items-center justify-center bg-neutral-100 text-sm text-neutral-500 sm:h-auto sm:w-56">No photo</div>
        )}
        <div className="flex-1 p-5">
          <div className="flex items-center justify-between gap-3">
            <span className={`rounded-full px-3 py-1 text-xs font-medium ${LABEL_STYLES[match.label]}`}>{LABELS[match.label]}</span>
            <span className="text-sm text-neutral-500">{match.score}% fit</span>
          </div>
          <h2 className="mt-3 font-serif text-2xl text-neutral-900">{categoryLabel(categories, report.category)}</h2>
          <p className="mt-1 text-neutral-800">{report.description || 'No description'}</p>
          <p className="mt-2 text-sm text-neutral-500">
            {where} · {report.kind === 'found' ? 'Found' : 'Lost'} {formatWhen(report.occurredAt)}
          </p>

          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-neutral-700">
            {match.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>

          {canClaim && (
            <button
              type="button"
              onClick={() => onClaim(report.id)}
              disabled={busy}
              className="mt-5 rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60"
            >
              {claiming ? 'Starting claim…' : 'This is mine — claim it'}
            </button>
          )}

          <FlagControl reportId={report.id} />

          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-neutral-600 underline">How this was scored</summary>
            <ul className="mt-3 space-y-2">
              {match.signals.map((s) => (
                <li key={s.name}>
                  <div className="flex justify-between text-neutral-700">
                    <span>
                      {SIGNAL_NAMES[s.name]} <span className="text-neutral-400">(weight {Math.round(s.weight * 100)}%)</span>
                    </span>
                    <span>{s.available ? `${s.value}%` : 'Not available'}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-neutral-100" aria-hidden="true">
                    <div className="h-1.5 rounded-full bg-neutral-900" style={{ width: `${s.available ? s.value : 0}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-neutral-500">Signals that are missing on either report are left out, which lowers confidence.</p>
          </details>
        </div>
      </div>
    </li>
  );
}


const FLAG_REASONS = [
  ['not_an_item', 'This is not a real item'],
  ['inappropriate', 'Inappropriate content'],
  ['spam_or_fake', 'Spam or fake'],
  ['personal_information', 'Shows personal information'],
  ['other', 'Something else'],
];

// Tells the venue's administrators that a listing looks wrong. The person flagging learns nothing more.
function FlagControl({ reportId }) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('not_an_item');
  const [state, setState] = useState({ busy: false, done: false, error: '' });

  if (state.done) return <p role="status" className="mt-3 text-sm text-neutral-600">Thank you. The venue administrators will take a look.</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 block text-sm text-neutral-500 underline">
        Report a problem with this listing
      </button>
    );
  }
  async function submit(event) {
    event.preventDefault();
    setState({ busy: true, done: false, error: '' });
    try {
      await apiRequest('/api/flags', { method: 'POST', body: { reportId, reason }, token });
      setState({ busy: false, done: true, error: '' });
    } catch (err) {
      setState({ busy: false, done: err.status === 409, error: err.status === 409 ? '' : err.message });
    }
  }
  return (
    <form onSubmit={submit} className="mt-3 space-y-2 text-sm">
      <label className="block text-neutral-800">
        What is wrong with this listing?
        <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5">
          {FLAG_REASONS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {state.error && (
        <p role="alert" className="text-red-800">
          {state.error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={state.busy} className="rounded-full border border-neutral-900 px-4 py-1.5 disabled:opacity-60">
          {state.busy ? 'Sending…' : 'Send report'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="underline">
          Cancel
        </button>
      </div>
    </form>
  );
}
