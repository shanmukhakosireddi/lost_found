import { useEffect, useRef, useState } from 'react';
import { prepareImage } from '../lib/resizeImage.js';
import Field from './Field.jsx';

const pad = (n) => String(n).padStart(2, '0');

// Value format of <input type="datetime-local">, in the user's own time zone.
export function toLocalInput(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const FIVE_MINUTES = 5 * 60 * 1000;
export const MAX_PHOTOS = 4;

// Used both to file a new report (no `initial`) and to edit an existing one (`initial` = the report).
// It never decides anything on its own: it validates quickly, builds FormData, and hands it to onSubmit.
export default function ReportForm({ kind, categories, venue, initial, submitLabel, submitting, error, serverErrors = {}, onSubmit, onCancel }) {
  const editing = Boolean(initial);
  const [category, setCategory] = useState(initial?.category ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [areaId, setAreaId] = useState(initial?.location.areaId ?? '');
  const [zoneId, setZoneId] = useState(initial?.location.zoneId ?? '');
  const [landmark, setLandmark] = useState(initial?.location.landmark ?? '');
  const [occurredAt, setOccurredAt] = useState(() => toLocalInput(initial ? new Date(initial.occurredAt) : new Date()));
  const [latestAllowed] = useState(() => toLocalInput(new Date()));
  const [privateDetails, setPrivateDetails] = useState(initial?.privateDetails ?? '');

  // Photos already on the report (by URL), the ones the user took off, and newly chosen ones.
  const [existingUrls, setExistingUrls] = useState(() => initial?.imageUrls ?? (initial?.imageUrl ? [initial.imageUrl] : []));
  const [removedUrls, setRemovedUrls] = useState([]);
  const [newPhotos, setNewPhotos] = useState([]); // { file, previewUrl }
  const [imageError, setImageError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [localErrors, setLocalErrors] = useState({});
  const previewsRef = useRef([]);

  useEffect(
    () => () => {
      previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const errors = { ...serverErrors, ...localErrors };
  const photos = [...existingUrls.map((url) => ({ url, existing: true })), ...newPhotos.map((p) => ({ url: p.previewUrl, previewUrl: p.previewUrl }))];
  const canAddMore = photos.length < MAX_PHOTOS;

  // The venue only lists areas that are still active. Keep a report's current one selectable.
  const areas = venue.areas.map((a) => ({ id: a.id, name: a.name, zones: a.zones }));
  if (areaId && !areas.some((a) => a.id === areaId)) {
    areas.push({ id: areaId, name: `${initial?.location.areaName ?? 'Current area'} (no longer available)`, zones: [] });
  }
  const zones = areas.find((a) => a.id === areaId)?.zones ?? [];
  const zoneOptions =
    zoneId && !zones.some((z) => z.id === zoneId)
      ? [...zones, { id: zoneId, name: `${initial?.location.zoneName ?? 'Current zone'} (no longer available)` }]
      : zones;

  async function handleFiles(e) {
    const input = e.target;
    const chosen = Array.from(input.files ?? []);
    if (chosen.length === 0) return;
    const room = MAX_PHOTOS - photos.length;
    setImageError(chosen.length > room ? `You can add up to ${MAX_PHOTOS} photos. Only the first ${room} were used.` : '');
    setPreparing(true);
    try {
      const added = [];
      for (const file of chosen.slice(0, room)) {
        try {
          const prepared = await prepareImage(file);
          const previewUrl = URL.createObjectURL(prepared);
          previewsRef.current.push(previewUrl);
          added.push({ file: prepared, previewUrl });
        } catch (err) {
          setImageError(err.message);
        }
      }
      if (added.length) setNewPhotos((current) => [...current, ...added]);
    } finally {
      setPreparing(false);
      input.value = '';
    }
  }

  function removePhoto(photo) {
    setImageError('');
    if (photo.existing) {
      setExistingUrls((urls) => urls.filter((u) => u !== photo.url));
      setRemovedUrls((urls) => [...urls, photo.url]);
    } else {
      URL.revokeObjectURL(photo.previewUrl);
      previewsRef.current = previewsRef.current.filter((u) => u !== photo.previewUrl);
      setNewPhotos((current) => current.filter((p) => p.previewUrl !== photo.previewUrl));
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    const found = {};
    if (!category) found.category = 'Choose a category';
    const hasLocation = areaId || landmark.trim() || initial?.location.coordinates;
    if (photos.length === 0 && !description.trim() && !hasLocation) {
      found.description = 'Add a photo, a description or a location';
    }
    if (!occurredAt) found.occurredAt = 'Choose when this happened';
    else if (new Date(occurredAt).getTime() > Date.now() + FIVE_MINUTES) found.occurredAt = 'The date cannot be in the future';
    setLocalErrors(found);
    if (Object.keys(found).length > 0) return;

    const form = new FormData();
    if (!editing) form.set('kind', kind);
    form.set('category', category);
    form.set('description', description.trim());
    form.set('occurredAt', new Date(occurredAt).toISOString());
    form.set('areaId', areaId);
    form.set('zoneId', areaId ? zoneId : '');
    form.set('landmark', landmark.trim());
    if (kind === 'found') form.set('privateDetails', privateDetails.trim());
    newPhotos.forEach((p) => form.append('images', p.file));
    if (removedUrls.length) form.set('removeImages', JSON.stringify(removedUrls));
    onSubmit(form);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
          {error}
        </p>
      )}

      <Field as="select" label="Category" value={category} onChange={(e) => setCategory(e.target.value)} error={errors.category}>
        <option value="">Choose a category…</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </Field>

      <Field
        as="textarea"
        label="Description"
        rows={4}
        maxLength={1000}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        hint="Colour, brand, size, stickers, scratches… anything that sets it apart."
        error={errors.description}
      />

      <fieldset>
        <legend className="block text-sm font-medium text-neutral-800">Photos</legend>
        {photos.length > 0 && (
          <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {photos.map((photo, i) => (
              <li key={photo.url} className="relative">
                <img src={photo.url} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-lg border border-neutral-200 object-cover" />
                <button
                  type="button"
                  onClick={() => removePhoto(photo)}
                  aria-label={`Remove photo ${i + 1}`}
                  className="absolute right-1.5 top-1.5 rounded-full bg-white/90 px-2.5 py-1 text-xs text-neutral-900 shadow"
                >
                  Remove
                </button>
                {i === 0 && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-xs text-neutral-700">Main photo</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {canAddMore && (
            <label className="cursor-pointer rounded-full border border-neutral-900 px-5 py-2 text-sm">
              {photos.length > 0 ? 'Add more photos' : 'Add photos'}
              <input type="file" accept="image/*" multiple onChange={handleFiles} disabled={preparing} className="sr-only" aria-label="Photo file" />
            </label>
          )}
          {preparing && <span role="status" className="text-sm text-neutral-500">Preparing photos…</span>}
        </div>
        {(imageError || errors.image || errors.images || errors.removeImages) && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {imageError || errors.image || errors.images || errors.removeImages}
          </p>
        )}
        <p className="mt-2 text-sm text-neutral-500">
          Up to {MAX_PHOTOS} photos. The first one is used to find matches. Photos are shrunk on your device and location data is removed.
        </p>
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          as="select"
          label="Area"
          value={areaId}
          onChange={(e) => {
            setAreaId(e.target.value);
            setZoneId('');
          }}
          error={errors.areaId}
        >
          <option value="">Not sure</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Field>
        <Field
          as="select"
          label="Floor or zone"
          value={zoneId}
          onChange={(e) => setZoneId(e.target.value)}
          disabled={!areaId || zoneOptions.length === 0}
          error={errors.zoneId}
        >
          <option value="">Not sure</option>
          {zoneOptions.map((z) => (
            <option key={z.id} value={z.id}>
              {z.name}
            </option>
          ))}
        </Field>
      </div>

      <Field
        label="Landmark or note"
        value={landmark}
        maxLength={200}
        onChange={(e) => setLandmark(e.target.value)}
        hint="Optional. For example: near the vending machine."
        error={errors.landmark}
      />

      <Field
        label={kind === 'found' ? 'When did you find it?' : 'When did you lose it?'}
        type="datetime-local"
        value={occurredAt}
        max={latestAllowed}
        onChange={(e) => setOccurredAt(e.target.value)}
        hint="An approximate time is fine."
        error={errors.occurredAt}
      />

      {kind === 'found' && (
        <Field
          as="textarea"
          label="Private details"
          rows={3}
          maxLength={1000}
          value={privateDetails}
          onChange={(e) => setPrivateDetails(e.target.value)}
          hint="Something only the owner would know, such as a lock-screen photo or an engraving. Only you can see this. It is used to check a claim and is never shown to the person claiming."
          error={errors.privateDetails}
        />
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={submitting || preparing} className="rounded-full bg-neutral-900 px-6 py-3 text-white disabled:opacity-60">
          {submitting ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-full border border-neutral-900 px-6 py-3">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}