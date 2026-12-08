import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockFetch, renderApp, sampleUser, sampleVenue } from '../test-utils.jsx';

const noVenueUser = { ...sampleUser, venueId: null };
const adminUser = { ...sampleUser, role: 'admin', venueId: 'v1' };
const venueList = {
  venues: [
    { id: 'v1', name: 'Demo Campus', type: 'college', description: 'Sample campus' },
    { id: 'v2', name: 'Spring Fest', type: 'event', description: '' },
  ],
};

beforeEach(() => localStorage.setItem('lf_token', 'saved-token'));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const venueV1 = { 'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }) };

// Routes mock responses by "METHOD /path". Every request a test makes must be listed.
function api(routes) {
  return mockFetch(
    (url, options = {}) => {
      const key = `${options.method || 'GET'} ${new URL(url).pathname}`;
      const handler = routes[key];
      if (!handler) throw new Error(`Unexpected request: ${key}`);
      return typeof handler === 'function' ? handler(options) : handler;
    },
    { autoVenue: false },
  );
}

describe('venue gate', () => {
  it('sends a user without a venue from / to the venue picker', async () => {
    api({ 'GET /api/auth/me': jsonResponse(200, { user: noVenueUser }), 'GET /api/venues': jsonResponse(200, venueList) });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /choose your venue/i })).toBeInTheDocument();
    expect(await screen.findByText('Spring Fest')).toBeInTheDocument();
  });

  it('shows the home page with venue details when a venue is set', async () => {
    api({ 'GET /api/auth/me': jsonResponse(200, { user: sampleUser }), ...venueV1 });
    renderApp('/');
    expect(await screen.findByText('Demo Campus')).toBeInTheDocument();
    expect(screen.getByText(/Library/)).toBeInTheDocument();
    expect(screen.getByText(/Ground Floor/)).toBeInTheDocument();
    expect(screen.getByText(/Cafeteria/)).toBeInTheDocument();
  });

  it('does not offer admins a venue picker or a change-venue link', async () => {
    api({ 'GET /api/auth/me': jsonResponse(200, { user: adminUser }), ...venueV1 });
    renderApp('/venue');
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /change venue/i })).not.toBeInTheDocument();
  });
});

describe('venue picker', () => {
  it('joins a venue and lands on the home page', async () => {
    let current = noVenueUser;
    const fetchMock = api({
      'GET /api/auth/me': () => jsonResponse(200, { user: current }),
      'GET /api/venues': jsonResponse(200, venueList),
      ...venueV1,
      'POST /api/venues/v1/join': () => {
        current = sampleUser;
        return jsonResponse(200, { user: sampleUser });
      },
    });
    renderApp('/venue');
    await userEvent.click(await screen.findByRole('button', { name: 'Join Demo Campus' }));
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(await screen.findByText(/Cafeteria/)).toBeInTheDocument();
    const join = fetchMock.mock.calls.find(([url]) => url.endsWith('/join'));
    expect(join[1].headers.Authorization).toBe('Bearer saved-token');
  });

  it('marks the current venue and lets a user switch', async () => {
    api({
      'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
      'GET /api/venues': jsonResponse(200, venueList),
      ...venueV1,
      'POST /api/venues/v2/join': jsonResponse(200, { user: { ...sampleUser, venueId: 'v2' } }),
      'GET /api/venues/v2': jsonResponse(200, { venue: { ...sampleVenue, id: 'v2', name: 'Spring Fest', areas: [] } }),
    });
    renderApp('/venue');
    expect(await screen.findByRole('button', { name: 'Join Demo Campus' })).toHaveTextContent('Current');
    await userEvent.click(screen.getByRole('button', { name: 'Join Spring Fest' }));
    expect(await screen.findByText('Spring Fest')).toBeInTheDocument();
    expect(await screen.findByText(/no areas have been set up/i)).toBeInTheDocument();
  });

  it('shows the error and stays on the page when joining fails', async () => {
    api({
      'GET /api/auth/me': jsonResponse(200, { user: noVenueUser }),
      'GET /api/venues': jsonResponse(200, venueList),
      'POST /api/venues/v1/join': jsonResponse(404, { error: 'Venue not found' }),
    });
    renderApp('/venue');
    await userEvent.click(await screen.findByRole('button', { name: 'Join Demo Campus' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Venue not found');
    expect(screen.getByRole('heading', { name: /choose your venue/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join Demo Campus' })).toBeEnabled();
  });

  it('shows an empty state when there are no venues', async () => {
    api({ 'GET /api/auth/me': jsonResponse(200, { user: noVenueUser }), 'GET /api/venues': jsonResponse(200, { venues: [] }) });
    renderApp('/venue');
    expect(await screen.findByText(/no venues are available yet/i)).toBeInTheDocument();
  });

  it('shows an error with a working retry when the list fails to load', async () => {
    let fail = true;
    api({
      'GET /api/auth/me': jsonResponse(200, { user: noVenueUser }),
      'GET /api/venues': () => (fail ? jsonResponse(500, { error: 'Internal server error' }) : jsonResponse(200, venueList)),
    });
    renderApp('/venue');
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Spring Fest')).toBeInTheDocument();
  });
});

describe('home page venue section', () => {
  it('shows an error with retry when the venue cannot be loaded', async () => {
    let fail = true;
    api({
      'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
      'GET /api/venues/v1': () => (fail ? jsonResponse(500, { error: 'Internal server error' }) : jsonResponse(200, { venue: sampleVenue })),
    });
    renderApp('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Demo Campus')).toBeInTheDocument();
  });
});