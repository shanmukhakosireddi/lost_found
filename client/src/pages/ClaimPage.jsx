import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { apiRequest } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import PhotoGallery from '../components/PhotoGallery.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { CLAIM_STATUS_LABELS } from '../lib/claimText.js';
import { categoryLabel, formatWhen } from '../lib/reportText.js';

const MAX_ANSWER = 500;

export default function ClaimPage() {
  const { id } = useParams();
  return <Claim key={id} id={id} />;
}

function Claim({ id }) {
  const { user, token } = useAuth();
  const { data, error, loading, reload } = useApiData(`/api/claims/${id}`);
  const categories = useApiData('/api/reports/categories');
  const [saved, setSaved] = useState(null); // the latest copy after answering or withdrawing
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirming, setConfirming] = useState(false);

  if (user.role === 'admin') return <Navigate to="/" replace />;
  const claim = saved ?? data?.claim;

  async function send(path, options, onDone) {
    setActionError('');
    setBusy(true);
    try {
      const result = await apiRequest(path, { ...options, token });
      setSaved(result.claim);
      onDone?.();
      return true;
    } catch (err) {
      setActionError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const submitAnswers = (answers) => send(`/api/claims/${id}/answers`, { method: 'POST', body: { answers } });
  const withdraw = () => send(`/api/claims/${id}`, { method: 'DELETE' }, () => setConfirming(false));

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link to="/claims" className="text-sm text-neutral-600 underline">
        ← My claims
      </Link>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading claim…</p>}
      {error && (
        <div role="alert" className="mt-6">
          <p className="text-neutral-800">{error.status === 404 ? 'This claim could not be found.' : error.message}</p>
          {error.status !== 404 && (
            <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          )}
        </div>
      )}

      {claim && (
        <>
          <p className="mt-6 text-xs uppercase tracking-[0.2em] text-neutral-500">Ownership claim · {CLAIM_STATUS_LABELS[claim.status]}</p>
          <h1 className="mt-2 font-serif text-4xl text-neutral-900">
            {claim.report ? categoryLabel(categories.data?.categories, claim.report.category) : 'Claim'}
          </h1>

          {claim.report && (
            <div className="mt-6 flex gap-4 rounded-lg border border-neutral-200 p-4">
              <PhotoGallery urls={claim.report.imageUrls} alt="The found item" mainClassName="h-24 w-24 rounded object-cover" className="shrink-0" />
              <div className="text-sm text-neutral-700">
                <p className="text-neutral-900">{claim.report.description || 'No description'}</p>
                <p className="mt-1 text-neutral-500">
                  {[claim.report.areaName, claim.report.zoneName].filter(Boolean).join(', ') || 'Location not given'} · Found {formatWhen(claim.report.occurredAt)}
                </p>
              </div>
            </div>
          )}

          {actionError && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {actionError}
            </p>
          )}

          <p role="status" className={`mt-6 rounded-lg px-3.5 py-2.5 text-sm ${BANNER[claim.status] ?? BANNER.answering}`}>
            {claim.message}
            {claim.status === 'evaluating' && (
              <>
                {' '}
                <button type="button" onClick={() => { setSaved(null); reload(); }} className="underline">
                  Refresh
                </button>
              </>
            )}
          </p>

          {(claim.status === 'verified' || claim.status === 'recovered') && (
            <Link to={`/claims/${id}/chat`} className="mt-4 inline-block rounded-full bg-neutral-900 px-6 py-2.5 text-sm text-white">
              {claim.status === 'verified' ? 'Chat with the finder' : 'See the conversation'}
            </Link>
          )}

          <ol className="mt-8 space-y-8">
            {claim.rounds.map((round, i) => (
              <li key={i}>
                <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">
                  {round.kind === 'predefined' ? 'First questions' : round.kind === 'admin' ? 'Questions from an administrator' : `Follow-up ${i}`}
                </h2>
                {round.answers ? (
                  <dl className="mt-3 space-y-3">
                    {round.questions.map((q, j) => (
                      <div key={q}>
                        <dt className="text-sm text-neutral-500">{q}</dt>
                        <dd className="text-neutral-900">{round.answers[j]}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  claim.currentRound === i && <AnswerForm key={i} questions={round.questions} busy={busy} onSubmit={submitAnswers} followUpsLeft={claim.adaptiveRoundsLeft} />
                )}
              </li>
            ))}
          </ol>

          {claim.status === 'answering' && (
            <div className="mt-10 border-t border-neutral-200 pt-6 text-sm">
              {!confirming ? (
                <button type="button" onClick={() => setConfirming(true)} className="underline">
                  Withdraw this claim
                </button>
              ) : (
                <span className="flex items-center gap-3">
                  Withdraw? You cannot claim this item again.
                  <button type="button" onClick={withdraw} disabled={busy} className="rounded-full bg-neutral-900 px-5 py-2 text-white disabled:opacity-60">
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
    </main>
  );
}

const BANNER = {
  answering: 'bg-neutral-100 text-neutral-800',
  evaluating: 'bg-neutral-100 text-neutral-800',
  verified: 'bg-emerald-50 text-emerald-900',
  inconclusive: 'bg-amber-50 text-amber-900',
  rejected: 'bg-red-50 text-red-800',
  withdrawn: 'bg-neutral-100 text-neutral-700',
  closed: 'bg-neutral-100 text-neutral-700',
  recovered: 'bg-emerald-50 text-emerald-900',
};

function AnswerForm({ questions, busy, onSubmit, followUpsLeft }) {
  const [answers, setAnswers] = useState(() => questions.map(() => ''));
  const [touched, setTouched] = useState(false);
  const missing = answers.some((a) => !a.trim());

  function handleSubmit(event) {
    event.preventDefault();
    setTouched(true);
    if (!missing) onSubmit(answers.map((a) => a.trim()));
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="mt-3 space-y-5">
      {questions.map((q, i) => (
        <div key={q}>
          <label htmlFor={`answer-${i}`} className="block text-sm text-neutral-800">
            {q}
          </label>
          <textarea
            id={`answer-${i}`}
            value={answers[i]}
            maxLength={MAX_ANSWER}
            rows={2}
            onChange={(e) => setAnswers((list) => list.map((a, j) => (j === i ? e.target.value : a)))}
            aria-invalid={touched && !answers[i].trim()}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
          />
          {touched && !answers[i].trim() && <p className="mt-1 text-sm text-red-700">Please answer this question</p>}
        </div>
      ))}
      <p className="text-xs text-neutral-500">
        Answer from memory, in your own words. Only the finder&apos;s private details are used to check them, and you won&apos;t see those.
        {followUpsLeft > 0 && ' If we need more detail, we may ask follow-up questions.'}
      </p>
      <button type="submit" disabled={busy} className="rounded-full bg-neutral-900 px-6 py-2.5 text-sm text-white disabled:opacity-60">
        {busy ? 'Checking your answers…' : 'Submit answers'}
      </button>
      {busy && <p role="status" className="text-sm text-neutral-500">This can take up to a minute.</p>}
    </form>
  );
}
