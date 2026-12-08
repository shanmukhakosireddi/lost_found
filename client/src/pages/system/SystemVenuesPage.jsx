import { useState } from 'react';
import Field from '../../components/Field.jsx';
import { useApiData } from '../../hooks/useApiData.js';
import { LoadError } from '../admin/adminUi.jsx';
import { buttonClass, ErrorLine, primaryClass, useSystemAction, VENUE_TYPE_LABELS } from './systemUi.jsx';

function VenueForm({ initial, submitLabel, onSubmit, onCancel, busy, error }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState(initial?.type ?? 'college');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [touched, setTouched] = useState(false);
  return (
    <form
      noValidate
      className="mt-4 space-y-4 rounded-lg border border-neutral-200 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (name.trim()) onSubmit({ name: name.trim(), type, description: description.trim() });
      }}
    >
      <Field label="Venue name" value={name} onChange={(e) => setName(e.target.value)} error={touched && !name.trim() ? 'Name is required' : undefined} maxLength={100} />
      <Field label="Type" as="select" value={type} onChange={(e) => setType(e.target.value)}>
        {Object.entries(VENUE_TYPE_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Field>
      <Field label="Description (optional)" as="textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      <ErrorLine>{error}</ErrorLine>
      <div className="flex gap-3">
        <button type="submit" disabled={busy} className={primaryClass}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function VenueRow({ venue, onChanged }) {
  const { run, busy, error, clear } = useSystemAction();
  const [editing, setEditing] = useState(false);

  async function save(body) {
    if (await run(`/venues/${venue.id}`, { method: 'PATCH', body })) {
      setEditing(false);
      onChanged();
    }
  }
  async function toggle() {
    if (await run(`/venues/${venue.id}/${venue.archived ? 'restore' : 'archive'}`, { method: 'POST' })) onChanged();
  }

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          <span className="block text-neutral-900">
            {venue.name} {venue.archived && <span className="ml-1 rounded bg-neutral-200 px-1.5 py-0.5 text-xs">Archived</span>}
          </span>
          <span className="text-sm text-neutral-500">
            {VENUE_TYPE_LABELS[venue.type]} · {venue.adminCount} active {venue.adminCount === 1 ? 'admin' : 'admins'} · {venue.areaCount} {venue.areaCount === 1 ? 'area' : 'areas'}
          </span>
        </span>
        <span className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => { clear(); setEditing(!editing); }} className={buttonClass} aria-label={`Edit ${venue.name}`}>
            Edit
          </button>
          <button type="button" disabled={busy} onClick={toggle} className={buttonClass} aria-label={`${venue.archived ? 'Restore' : 'Archive'} ${venue.name}`}>
            {venue.archived ? 'Restore' : 'Archive'}
          </button>
        </span>
      </div>
      {!editing && <ErrorLine>{error}</ErrorLine>}
      {editing && <VenueForm initial={venue} submitLabel="Save changes" onSubmit={save} onCancel={() => setEditing(false)} busy={busy} error={error} />}
    </li>
  );
}

export default function SystemVenuesPage() {
  const { data, error, loading, reload } = useApiData('/api/system/venues');
  const { run, busy, error: createError, clear } = useSystemAction();
  const [creating, setCreating] = useState(false);

  async function create(body) {
    if (await run('/venues', { method: 'POST', body })) {
      setCreating(false);
      reload();
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-4xl text-neutral-900">Venues</h1>
        {!creating && (
          <button type="button" onClick={() => { clear(); setCreating(true); }} className={primaryClass}>
            New venue
          </button>
        )}
      </div>
      <p className="mt-2 text-sm text-neutral-600">An archived venue is hidden from people choosing a venue. Nothing is deleted, and it can be restored. Areas and zones are managed by the venue&apos;s own admins.</p>
      {creating && <VenueForm submitLabel="Create venue" onSubmit={create} onCancel={() => setCreating(false)} busy={busy} error={createError} />}
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data && data.venues.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">There are no venues yet.</p>}
      {data && data.venues.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {data.venues.map((v) => (
            <VenueRow key={v.id} venue={v} onChanged={reload} />
          ))}
        </ul>
      )}
    </>
  );
}
