import { useState } from 'react';
import { apiRequest } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';

export const VENUE_TYPE_LABELS = { college: 'College', institution: 'Institution', event: 'Event' };

export const SYSTEM_ACTIONS = {
  venue_created: 'Created a venue',
  venue_updated: 'Edited a venue',
  venue_archived: 'Archived a venue',
  venue_restored: 'Restored a venue',
  admin_created: 'Created an admin',
  admin_assigned: 'Assigned an admin to a venue',
  admin_disabled: 'Disabled an admin',
  admin_enabled: 'Enabled an admin',
  admin_password_reset: "Reset an admin's password",
};

// Calls /api/system/<path> with the signed-in token. Returns the response, or null after setting `error`.
// `lastAdmin` is true when the server wants an explicit confirmation before leaving a venue with no active admin.
export function useSystemAction() {
  const { token } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastAdmin, setLastAdmin] = useState(false);
  async function run(path, options = {}) {
    setError('');
    setLastAdmin(false);
    setBusy(true);
    try {
      return await apiRequest(`/api/system${path}`, { ...options, token });
    } catch (err) {
      if (err.status === 409 && err.details?.some((d) => d.message === 'last_admin')) setLastAdmin(true);
      setError(err.details?.[0]?.message && err.status === 400 ? `${err.message}: ${err.details.map((d) => d.message).join(', ')}` : err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, lastAdmin, clear: () => { setError(''); setLastAdmin(false); } };
}

export function ErrorLine({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
      {children}
    </p>
  );
}

export const buttonClass = 'rounded-full border border-neutral-900 px-4 py-1.5 text-sm disabled:opacity-60';
export const primaryClass = 'rounded-full bg-neutral-900 px-5 py-2 text-sm text-white disabled:opacity-60';
