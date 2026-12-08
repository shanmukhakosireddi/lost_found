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
export function mockFetch(handler) {
  const fn = vi.fn(async (url, options) => handler(url, options));
  vi.stubGlobal('fetch', fn);
  return fn;
}

export const sampleUser = { id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'user', venueId: null };