import { useState } from 'react';
import { useSearchParams } from 'react-router';
import Field from '../../components/Field.jsx';
import { useApiData } from '../../hooks/useApiData.js';
import { LoadError, Pager } from '../admin/adminUi.jsx';
import { buttonClass, ErrorLine, primaryClass, useSystemAction } from './systemUi.jsx';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function CreateAdminForm({ venues, onDone, onCancel }) {
  const { run, busy, error } = useSystemAction();
  const [form, setForm] = useState({ name: '', email: '', password: '', venueId: venues[0]?.id ?? '' });
  const [touched, setTouched] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const problems = {
    name: !form.name.trim() && 'Name is required',
    email: !EMAIL.test(form.email.trim()) && 'Enter a valid email',
    password: form.password.length < 8 && 'Password must be at least 8 characters',
    venueId: !form.venueId && 'Choose a venue',
  };
  const show = (key) => (touched ? problems[key] || undefined : undefined);

  async function submit(e) {
    e.preventDefault();
    setTouched(true);
    if (Object.values(problems).some(Boolean)) return;
    if (await run('/admins', { method: 'POST', body: { ...form, name: form.name.trim(), email: form.email.trim() } })) onDone();
  }

  return (
    <form noValidate onSubmit={submit} className="mt-4 space-y-4 rounded-lg border border-neutral-200 p-5">
      <Field label="Name" value={form.name} onChange={set('name')} error={show('name')} maxLength={100} />
      <Field label="Email" type="email" value={form.email} onChange={set('email')} error={show('email')} />
      <Field label="Temporary password" type="text" autoComplete="off" value={form.password} onChange={set('password')} error={show('password')} hint="Share it with the admin securely. They are not emailed anything." />
      <Field label="Venue" as="select" value={form.venueId} onChange={set('venueId')} error={show('venueId')}>
        {venues.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </Field>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex gap-3">
        <button type="submit" disabled={busy} className={primaryClass}>
          Create admin
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AdminRow({ admin, venues, onChanged }) {
  const { run, busy, error, lastAdmin, clear } = useSystemAction();
  const [mode, setMode] = useState(null); // 'assign' | 'password' | null
  const [venueId, setVenueId] = useState(admin.venueId ?? '');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(null); // the action waiting for a "last admin" confirmation

  async function perform(action, confirm) {
    const send = (path, body) => run(path, { method: 'POST', body });
    let res;
    if (action === 'assign') res = await send(`/admins/${admin.id}/assign`, { venueId, ...(confirm ? { confirm: true } : {}) });
    if (action === 'disable') res = await send(`/admins/${admin.id}/disable`, confirm ? { confirm: true } : {});
    if (action === 'enable') res = await send(`/admins/${admin.id}/enable`);
    if (action === 'password') res = await send(`/admins/${admin.id}/password`, { password });
    if (res) {
      setPending(null);
      setMode(null);
      setPassword('');
      onChanged(action === 'password' ? `Password changed for ${admin.name}. They have been signed out everywhere.` : '');
    } else {
      setPending(action);
    }
  }

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          <span className="block text-neutral-900">
            {admin.name} {admin.disabled && <span className="ml-1 rounded bg-neutral-200 px-1.5 py-0.5 text-xs">Disabled</span>}
          </span>
          <span className="text-sm text-neutral-500">
            {admin.email} · {admin.venueName ?? 'No venue'}
          </span>
        </span>
        <span className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={buttonClass} aria-label={`Change venue for ${admin.name}`} onClick={() => { clear(); setMode(mode === 'assign' ? null : 'assign'); }}>
            Change venue
          </button>
          <button type="button" disabled={busy} className={buttonClass} aria-label={`Reset password for ${admin.name}`} onClick={() => { clear(); setMode(mode === 'password' ? null : 'password'); }}>
            Reset password
          </button>
          <button type="button" disabled={busy} className={buttonClass} aria-label={`${admin.disabled ? 'Enable' : 'Disable'} ${admin.name}`} onClick={() => perform(admin.disabled ? 'enable' : 'disable')}>
            {admin.disabled ? 'Enable' : 'Disable'}
          </button>
        </span>
      </div>
      {mode === 'assign' && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-56">
            <Field label={`Venue for ${admin.name}`} as="select" value={venueId} onChange={(e) => setVenueId(e.target.value)}>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Field>
          </div>
          <button type="button" disabled={busy || !venueId} className={primaryClass} onClick={() => perform('assign')}>
            Assign
          </button>
        </div>
      )}
      {mode === 'password' && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-56">
            <Field label={`New password for ${admin.name}`} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters." />
          </div>
          <button type="button" disabled={busy || password.length < 8} className={primaryClass} onClick={() => perform('password')}>
            Set password
          </button>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>
      {lastAdmin && pending && (
        <button type="button" disabled={busy} className={`${buttonClass} mt-3`} onClick={() => perform(pending, true)}>
          Continue anyway
        </button>
      )}
    </li>
  );
}

export default function SystemAdminsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const admins = useApiData(`/api/system/admins?page=${page}`);
  const venues = useApiData('/api/system/venues');
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const active = venues.data?.venues.filter((v) => !v.archived) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-4xl text-neutral-900">Admins</h1>
        {!creating && active.length > 0 && (
          <button type="button" onClick={() => setCreating(true)} className={primaryClass}>
            New admin
          </button>
        )}
      </div>
      <p className="mt-2 text-sm text-neutral-600">Each admin looks after one venue. A venue can have several admins. Disabling an admin signs them out at once.</p>
      {venues.data && active.length === 0 && <p className="mt-4 text-sm text-neutral-700">Create a venue first, then add admins to it.</p>}
      {creating && (
        <CreateAdminForm
          venues={active}
          onCancel={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            admins.reload();
            venues.reload();
          }}
        />
      )}
      {notice && <p role="status" className="mt-4 text-sm text-neutral-700">{notice}</p>}
      {admins.loading && <p role="status" className="mt-6 text-neutral-500">Loading…</p>}
      {admins.error && <LoadError error={admins.error} reload={admins.reload} />}
      {admins.data && admins.data.items.length === 0 && <p className="mt-8 rounded-lg border border-neutral-200 p-6 text-neutral-800">There are no admins yet.</p>}
      {admins.data && admins.data.items.length > 0 && (
        <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200">
          {admins.data.items.map((a) => (
            <AdminRow key={a.id} admin={a} venues={active} onChanged={(msg) => { setNotice(msg); admins.reload(); venues.reload(); }} />
          ))}
        </ul>
      )}
      {admins.data && <Pager page={admins.data.page} hasMore={admins.data.hasMore} onPage={(p) => setParams({ page: String(p) })} />}
    </>
  );
}
