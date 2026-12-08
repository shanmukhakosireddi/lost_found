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
export const sampleCategories = [
  { id: 'phone', label: 'Phone' },
  { id: 'keys', label: 'Keys' },
  { id: 'wallet_purse', label: 'Wallet or purse' },
];

export const sampleReport = {
  id: 'r1',
  kind: 'lost',
  category: 'phone',
  description: 'Black phone with a cracked corner',
  imageUrl: null,
  imageUrls: [],
  occurredAt: '2026-03-01T10:30:00.000Z',
  status: 'active',
  venue: { id: 'v1', name: 'Demo Campus' },
  location: { areaId: 'a1', areaName: 'Library', zoneId: 'z1', zoneName: 'Ground Floor', coordinates: null, landmark: '' },
  createdAt: '2026-03-01T11:00:00.000Z',
  updatedAt: '2026-03-01T11:00:00.000Z',
};

// Answers requests from a table keyed "METHOD /path". A value is a response, or a function
// (options, url) => response. Any request that is not listed fails the test.
export function routeFetch(routes) {
  return mockFetch(
    (url, options = {}) => {
      const parsed = new URL(url);
      const key = `${options.method || 'GET'} ${parsed.pathname}`;
      const handler = routes[key];
      if (!handler) throw new Error(`Unexpected request: ${key}`);
      return typeof handler === 'function' ? handler(options, parsed) : handler;
    },
    { autoVenue: false },
  );
}