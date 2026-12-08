import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import App from './App.jsx';

export function renderApp(route = '/') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <App />
    </MemoryRouter>,
  );
}

export function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Replaces global fetch. `handler(url, options)` returns a response (or throws to simulate no network).
// By default GET /api/venues/v1 answers with sampleVenue; pass { autoVenue: false } to handle it yourself.
export function mockFetch(handler, { autoVenue = true } = {}) {
  const fn = vi.fn(async (url, options) => {
    if (autoVenue && /\/api\/venues\/v1$/.test(url)) return jsonResponse(200, { venue: sampleVenue });
    return handler(url, options);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

export const sampleUser = { id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'user', venueId: 'v1' };
export const sampleVenue = {
  id: 'v1',
  name: 'Demo Campus',
  type: 'college',
  description: '',
  coordinates: null,
  areas: [
    { id: 'a1', name: 'Library', coordinates: null, nearbyAreaIds: [], archived: false, zones: [{ id: 'z1', name: 'Ground Floor', kind: 'floor', description: '', archived: false }] },
    { id: 'a2', name: 'Cafeteria', coordinates: null, nearbyAreaIds: [], archived: false, zones: [] },
  ],
};