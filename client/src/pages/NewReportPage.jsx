import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { apiRequest } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { fieldErrorsFromApi } from '../auth/validation.js';
import ReportForm from '../components/ReportForm.jsx';
import { useApiData } from '../hooks/useApiData.js';

export default function NewReportPage() {
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'found' ? 'found' : 'lost';

  const categories = useApiData('/api/reports/categories');
  const venue = useApiData(user.venueId ? `/api/venues/${user.venueId}` : null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [serverErrors, setServerErrors] = useState({});

  if (user.role === 'admin') return <Navigate to="/" replace />;

  async function handleSubmit(form) {
    setError('');
    setServerErrors({});
    setSubmitting(true);
    try {
      const data = await apiRequest('/api/reports', { method: 'POST', body: form, token });
      navigate(`/reports/${data.report.id}`, { state: { justCreated: true } });
    } catch (err) {
      const fields = fieldErrorsFromApi(err.details);
      if (Object.keys(fields).length > 0) setServerErrors(fields);
      else setError(err.message);
      setSubmitting(false);
    }
  }

  const loading = categories.loading || venue.loading;
  const loadError = categories.error || venue.error;

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link to="/" className="text-sm text-neutral-600 underline">
        ← Home
      </Link>
      <h1 className="mt-4 font-serif text-4xl text-neutral-900">{kind === 'found' ? 'Report a found item' : 'Report a lost item'}</h1>

      <div role="group" aria-label="Report type" className="mt-6 inline-flex rounded-full border border-neutral-900 p-1 text-sm">
        {['lost', 'found'].map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setParams({ kind: k })}
            className={`rounded-full px-5 py-1.5 ${kind === k ? 'bg-neutral-900 text-white' : ''}`}
          >
            {k === 'lost' ? 'I lost something' : 'I found something'}
          </button>
        ))}
      </div>

      <div className="mt-8">
        {loading && <p role="status" className="text-neutral-500">Loading…</p>}
        {loadError && (
          <div role="alert">
            <p className="text-neutral-800">{loadError.message}</p>
            <button
              type="button"
              onClick={() => {
                categories.reload();
                venue.reload();
              }}
              className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm"
            >
              Try again
            </button>
          </div>
        )}
        {categories.data && venue.data && (
          <ReportForm
            key={kind}
            kind={kind}
            categories={categories.data.categories}
            venue={venue.data.venue}
            submitLabel="Submit report"
            submitting={submitting}
            error={error}
            serverErrors={serverErrors}
            onSubmit={handleSubmit}
          />
        )}
      </div>
    </main>
  );
}