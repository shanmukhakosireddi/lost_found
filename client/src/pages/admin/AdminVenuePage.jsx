import { useState } from 'react';
import { apiRequest } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useApiData } from '../../hooks/useApiData.js';
import { LoadError } from './adminUi.jsx';

export default function AdminVenuePage() {
  const { user, token } = useAuth();
  const { data, error, loading, reload } = useApiData(`/api/venues/${user.venueId}?includeArchived=true`);
  const [saved, setSaved] = useState(null); // the venue as returned by the last edit
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const venue = saved ?? data?.venue;

  async function send(path, method, body) {
    setActionError('');
    setBusy(true);
    try {
      const result = await apiRequest(`/api/venues/${user.venueId}${path}`, { method, body, token });
      setSaved(result.venue);
      return true;
    } catch (err) {
      setActionError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="font-serif text-4xl text-neutral-900">{venue ? venue.name : 'Venue'}</h1>
      <p className="mt-2 text-sm text-neutral-600">Areas and zones are what people choose from when they report an item. Archiving hides one without breaking existing reports.</p>
      {loading && <p role="status" className="mt-6 text-neutral-500">Loading venue…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {actionError && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
          {actionError}
        </p>
      )}
      {venue && (
        <>
          {venue.areas.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">No areas yet. Add the first one below.</p>}
          <ul className="mt-8 space-y-6">
            {venue.areas.map((area) => (
              <li key={area.id} className="rounded-lg border border-neutral-200 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-serif text-xl text-neutral-900">
                      {area.name}
                      {area.archived && <span className="ml-2 text-sm text-neutral-500">(archived)</span>}
                    </p>
                    {area.coordinates && (
                      <p className="text-sm text-neutral-500">
                        {area.coordinates.lat}, {area.coordinates.lng}
                      </p>
                    )}
                  </div>
                  {!area.archived && (
                    <button type="button" disabled={busy} onClick={() => send(`/areas/${area.id}`, 'DELETE')} className="shrink-0 text-sm underline disabled:opacity-60">
                      Archive area
                    </button>
                  )}
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {area.zones.map((zone) => (
                    <li key={zone.id} className="flex items-center justify-between gap-4">
                      <span className="text-neutral-800">
                        {zone.name} <span className="text-neutral-500">({zone.kind}){zone.archived && ' · archived'}</span>
                      </span>
                      {!zone.archived && (
                        <button type="button" disabled={busy} onClick={() => send(`/areas/${area.id}/zones/${zone.id}`, 'DELETE')} className="text-neutral-700 underline disabled:opacity-60">
                          Archive
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {!area.archived && <AddZone areaName={area.name} busy={busy} onAdd={(body) => send(`/areas/${area.id}/zones`, 'POST', body)} />}
              </li>
            ))}
          </ul>
          <AddArea busy={busy} onAdd={(body) => send('/areas', 'POST', body)} />
        </>
      )}
    </>
  );
}

function AddZone({ areaName, busy, onAdd }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('zone');
  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim() && (await onAdd({ name: name.trim(), kind }))) setName('');
      }}
      className="mt-4 flex flex-wrap items-end gap-3"
    >
      <label className="text-sm text-neutral-800">
        New zone in {areaName}
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className="mt-1 block rounded-lg border border-neutral-300 px-3 py-1.5" />
      </label>
      <label className="text-sm text-neutral-800">
        Kind
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5">
          <option value="zone">Zone</option>
          <option value="floor">Floor</option>
        </select>
      </label>
      <button type="submit" disabled={busy || !name.trim()} className="rounded-full border border-neutral-900 px-4 py-1.5 text-sm disabled:opacity-50">
        Add zone
      </button>
    </form>
  );
}

function AddArea({ busy, onAdd }) {
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const half = (lat === '') !== (lng === '');
  return (
    <form
      noValidate
      aria-label="Add an area"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || half) return;
        const coordinates = lat !== '' ? { lat: Number(lat), lng: Number(lng) } : undefined;
        if (await onAdd({ name: name.trim(), ...(coordinates && { coordinates }) })) {
          setName('');
          setLat('');
          setLng('');
        }
      }}
      className="mt-10 border-t border-neutral-200 pt-6"
    >
      <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Add an area</h2>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm text-neutral-800">
          Area name
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className="mt-1 block rounded-lg border border-neutral-300 px-3 py-1.5" />
        </label>
        <label className="text-sm text-neutral-800">
          Latitude (optional)
          <input value={lat} inputMode="decimal" onChange={(e) => setLat(e.target.value)} className="mt-1 block w-32 rounded-lg border border-neutral-300 px-3 py-1.5" />
        </label>
        <label className="text-sm text-neutral-800">
          Longitude (optional)
          <input value={lng} inputMode="decimal" onChange={(e) => setLng(e.target.value)} className="mt-1 block w-32 rounded-lg border border-neutral-300 px-3 py-1.5" />
        </label>
        <button type="submit" disabled={busy || !name.trim() || half} className="rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-50">
          Add area
        </button>
      </div>
      {half && <p className="mt-2 text-sm text-red-700">Give both latitude and longitude, or neither.</p>}
    </form>
  );
}
