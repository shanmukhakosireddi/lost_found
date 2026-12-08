import { Link } from 'react-router';
import { useApiData } from '../../hooks/useApiData.js';
import { LoadError } from './adminUi.jsx';

function Stat({ label, value, to }) {
  const inner = (
    <>
      <span className="block font-serif text-4xl text-neutral-900">{value}</span>
      <span className="text-sm text-neutral-600">{label}</span>
    </>
  );
  return to ? (
    <Link to={to} className="block rounded-lg border border-neutral-200 p-4 hover:border-neutral-900">
      {inner}
    </Link>
  ) : (
    <div className="rounded-lg border border-neutral-200 p-4">{inner}</div>
  );
}

export default function AdminOverviewPage() {
  const { data, error, loading, reload } = useApiData('/api/admin/overview');
  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">Overview</h1>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading overview…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && (
        <>
          <section aria-label="Needs attention" className="mt-8">
            <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Needs attention</h2>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Stat label="Claims awaiting review" value={data.awaitingReview} to="/admin/claims" />
              <Stat label="Open flags" value={data.openFlags} to="/admin/flags" />
              <Stat label="Handovers not finished" value={data.stuckHandovers} to="/admin/handovers" />
              <Stat label="Restricted people" value={data.restrictedUsers} to="/admin/people" />
            </div>
          </section>
          <section aria-label="Reports" className="mt-10">
            <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Reports</h2>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Lost, active" value={data.reports.lost.active} to="/admin/reports?kind=lost&status=active" />
              <Stat label="Found, active" value={data.reports.found.active} to="/admin/reports?kind=found&status=active" />
              <Stat label="Recovered" value={data.reports.found.recovered} to="/admin/reports?kind=found&status=recovered" />
              <Stat label="Claimed" value={data.reports.lost.claimed + data.reports.found.claimed} to="/admin/reports?status=claimed" />
              <Stat label="Closed" value={data.reports.lost.closed + data.reports.found.closed} to="/admin/reports?status=closed" />
            </div>
          </section>
          <section aria-label="Claims" className="mt-10">
            <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Claims by state</h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
              {Object.entries(data.claims).map(([status, n]) => (
                <div key={status} className="flex justify-between border-b border-neutral-100 py-1">
                  <dt className="text-neutral-600">{status}</dt>
                  <dd className="text-neutral-900">{n}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </>
  );
}
