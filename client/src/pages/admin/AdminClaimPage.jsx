import { useState } from 'react';
import { Link, useParams } from 'react-router';
import PhotoGallery from '../../components/PhotoGallery.jsx';
import { useApiData } from '../../hooks/useApiData.js';
import { CLAIM_STATUS_LABELS } from '../../lib/claimText.js';
import { categoryLabel, formatWhen } from '../../lib/reportText.js';
import { FACT_LABELS, LoadError, ReasonForm, RestrictButton, useAdminAction } from './adminUi.jsx';

export default function AdminClaimPage() {
  const { id } = useParams();
  return <Review key={id} id={id} />;
}

function Review({ id }) {
  const { data, error, loading, reload } = useApiData(`/api/admin/claims/${id}`);
  const categories = useApiData('/api/reports/categories');
  const [saved, setSaved] = useState(null);
  const claim = saved ?? data?.claim;

  return (
    <>
      <Link to="/admin/claims" className="text-sm text-neutral-600 underline">
        ← Claims
      </Link>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading claim…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {claim && <Detail claim={claim} categories={categories.data?.categories} onSaved={setSaved} />}
    </>
  );
}

function Detail({ claim, categories, onSaved }) {
  const [mode, setMode] = useState(null); // 'decide:verified' | 'decide:rejected' | 'ask'
  const decision = useAdminAction();
  const info = useAdminAction();
  const underReview = claim.status === 'inconclusive';
  const found = claim.foundReport;

  return (
    <>
      <p className="mt-6 text-xs uppercase tracking-[0.2em] text-neutral-500">Claim review · {CLAIM_STATUS_LABELS[claim.status]}</p>
      <h1 className="mt-2 font-serif text-4xl text-neutral-900">{found ? categoryLabel(categories, found.category) : 'Claim'}</h1>

      <section aria-label="People" className="mt-6 grid gap-6 sm:grid-cols-2">
        <div>
          <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Claimant</h2>
          <p className="mt-2 text-neutral-900">{claim.claimant.name}</p>
          <p className="text-sm text-neutral-600">
            Claims in this venue: {claim.claimant.history.total} (verified {claim.claimant.history.verified}, rejected {claim.claimant.history.rejected}, withdrawn{' '}
            {claim.claimant.history.withdrawn})
          </p>
          <div className="mt-2">
            <RestrictButton userId={claim.claimant.id} name={claim.claimant.name} />
          </div>
        </div>
        <div>
          <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Finder</h2>
          <p className="mt-2 text-neutral-900">{claim.finder.name}</p>
        </div>
      </section>

      {found && (
        <section aria-label="Found item" className="mt-8">
          <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">The found item</h2>
          <div className="mt-3 flex gap-4 rounded-lg border border-neutral-200 p-4">
            <PhotoGallery urls={found.imageUrls} alt="The found item" mainClassName="h-24 w-24 rounded object-cover" className="shrink-0" />
            <div className="text-sm text-neutral-700">
              <p className="text-neutral-900">{found.description || 'No description'}</p>
              <p className="mt-1 text-neutral-500">
                {[found.areaName, found.zoneName].filter(Boolean).join(', ') || 'Location not given'} · Found {formatWhen(found.occurredAt)}
              </p>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="text-xs uppercase tracking-[0.2em] text-amber-900">Finder&apos;s private details · visible to administrators only</p>
            <p className="mt-2 text-neutral-900">{found.privateDetails || 'The finder gave no private details.'}</p>
          </div>
        </section>
      )}

      {claim.aiAssessment && (
        <section aria-label="AI suggestion" className="mt-8">
          <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">AI suggestion, not a verdict</h2>
          <p className="mt-2 text-sm text-neutral-600">
            The model only compared the answers with each private detail. It cannot tell whether someone is honest. You decide.
          </p>
          <ul className="mt-3 divide-y divide-neutral-200 border-y border-neutral-200">
            {claim.aiAssessment.facts.map((f) => (
              <li key={f.text} className="py-3">
                <p className="text-neutral-900">{f.text}</p>
                <p className="text-sm text-neutral-600">
                  {FACT_LABELS[f.status]}
                  {f.quote && <span> — claimant wrote “{f.quote}”</span>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Answers" className="mt-8">
        <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Questions and answers</h2>
        <ol className="mt-3 space-y-6">
          {claim.rounds.map((round, i) => (
            <li key={i}>
              <p className="text-xs text-neutral-500">{round.kind === 'predefined' ? 'First questions' : round.kind === 'admin' ? 'Asked by an administrator' : `Follow-up ${i}`}</p>
              <dl className="mt-2 space-y-3">
                {round.questions.map((q, j) => (
                  <div key={q}>
                    <dt className="text-sm text-neutral-500">{q}</dt>
                    <dd className="text-neutral-900">{round.answers ? round.answers[j] : <span className="text-neutral-500">Not answered yet</span>}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      </section>

      {claim.decision && (
        <p role="status" className="mt-8 rounded-lg bg-neutral-100 px-3.5 py-2.5 text-sm text-neutral-800">
          {claim.decision.outcome === 'verified' ? 'Approved' : 'Rejected'} by {claim.decision.by} on {formatWhen(claim.decision.at)}. Note: {claim.decision.note}
        </p>
      )}

      {!underReview && !claim.decision && (
        <p className="mt-8 text-sm text-neutral-600">
          {claim.status === 'answering' ? 'Waiting for the claimant to answer. You can decide once they have.' : 'This claim is not waiting for a decision.'}
        </p>
      )}

      {underReview && (
        <section aria-label="Decision" className="mt-10 border-t border-neutral-200 pt-6">
          <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Your decision</h2>
          {!mode && (
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" onClick={() => setMode('decide:verified')} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white">
                Approve this claim
              </button>
              <button type="button" onClick={() => setMode('decide:rejected')} className="rounded-full border border-neutral-900 px-5 py-2 text-sm">
                Reject this claim
              </button>
              {claim.infoRequestsLeft > 0 ? (
                <button type="button" onClick={() => setMode('ask')} className="rounded-full border border-neutral-300 px-5 py-2 text-sm">
                  Ask for more information ({claim.infoRequestsLeft} left)
                </button>
              ) : (
                <span className="self-center text-sm text-neutral-500">No more questions can be asked on this claim.</span>
              )}
            </div>
          )}
          {mode?.startsWith('decide:') && (
            <ReasonForm
              label={mode === 'decide:verified' ? 'Why are you approving? Both items will be marked claimed. This note is internal.' : 'Why are you rejecting? This note is internal and is not shown to the claimant.'}
              confirmLabel={mode === 'decide:verified' ? 'Approve claim' : 'Reject claim'}
              busy={decision.busy}
              error={decision.error}
              max={1000}
              onCancel={() => {
                decision.clearError();
                setMode(null);
              }}
              onSubmit={async (note) => {
                const result = await decision.run(`/claims/${claim.id}/decision`, { method: 'POST', body: { outcome: mode.slice(7), note } });
                if (result) onSaved(result.claim);
              }}
            />
          )}
          {mode === 'ask' && (
            <QuestionsForm
              busy={info.busy}
              error={info.error}
              onCancel={() => {
                info.clearError();
                setMode(null);
              }}
              onSubmit={async (questions) => {
                const result = await info.run(`/claims/${claim.id}/info-request`, { method: 'POST', body: { questions } });
                if (result) onSaved(result.claim);
              }}
            />
          )}
        </section>
      )}
    </>
  );
}

function QuestionsForm({ busy, error, onSubmit, onCancel }) {
  const [questions, setQuestions] = useState(['']);
  const [touched, setTouched] = useState(false);
  const filled = questions.map((q) => q.trim()).filter(Boolean);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (filled.length > 0) onSubmit(filled);
      }}
      className="mt-3 space-y-3"
    >
      <p className="text-sm text-neutral-700">Write up to 3 short questions. The claimant answers them here, and you read the answers yourself. Do not repeat the private details in a question.</p>
      {questions.map((q, i) => (
        <div key={i}>
          <label htmlFor={`question-${i}`} className="block text-sm text-neutral-800">
            Question {i + 1}
          </label>
          <input
            id={`question-${i}`}
            value={q}
            maxLength={200}
            onChange={(e) => setQuestions((list) => list.map((x, j) => (j === i ? e.target.value : x)))}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
          />
        </div>
      ))}
      {touched && filled.length === 0 && <p className="text-sm text-red-700">Write at least one question</p>}
      {questions.length < 3 && (
        <button type="button" onClick={() => setQuestions((list) => [...list, ''])} className="text-sm underline">
          Add another question
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60">
          {busy ? 'Sending…' : 'Send to the claimant'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm underline">
          Cancel
        </button>
      </div>
    </form>
  );
}
