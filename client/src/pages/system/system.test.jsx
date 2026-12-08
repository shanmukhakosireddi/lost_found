import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleUser } from '../../test-utils.jsx';

const sysUser = { id: 'sys', email: 'root@example.com', name: 'Root', role: 'system_admin', venueId: null };
const venue = (over = {}) => ({ id: 'v1', name: 'Campus A', type: 'college', description: '', coordinates: null, archived: false, areaCount: 2, adminCount: 1, ...over });
const admin = (over = {}) => ({ id: 'a1', name: 'Ada', email: 'ada@example.com', venueId: 'v1', venueName: 'Campus A', disabled: false, createdAt: '2026-03-01T00:00:00.000Z', ...over });
const paged = (items) => jsonResponse(200, { items, page: 1, pageSize: 20, total: items.length, hasMore: false });
const base = { 'GET /api/auth/me': jsonResponse(200, { user: sysUser }) };
const bodyOf = (fetchMock, method, suffix) => {
  const call = fetchMock.mock.calls.findLast(([url, o]) => o?.method === method && url.endsWith(suffix));
  return call && JSON.parse(call[1].body);
};

beforeEach(() => localStorage.setItem('lf_token', 'saved-token'));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('getting in', () => {
  it('sends a regular user away from system administration', async () => {
    routeFetch({ 'GET /api/auth/me': jsonResponse(200, { user: sampleUser }), 'GET /api/venues/v1': jsonResponse(200, { venue: { id: 'v1', name: 'Campus', type: 'college', areas: [] } }) });
    renderApp('/system');
    expect(await screen.findByRole('heading', { name: /Hello, Asha/ })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'System administration' })).not.toBeInTheDocument();
  });

  it('shows a system admin the home page without asking for a venue, with a link to the console', async () => {
    routeFetch(base);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Open system administration' })).toHaveAttribute('href', '/system');
    expect(screen.queryByText('Your venue')).not.toBeInTheDocument();
  });

  it('lands a system admin on the venues page after signing in', async () => {
    localStorage.clear();
    routeFetch({ 'POST /api/auth/login': jsonResponse(200, { token: 't', user: sysUser }), 'GET /api/system/venues': jsonResponse(200, { venues: [venue()] }) });
    renderApp('/login');
    await userEvent.type(screen.getByLabelText('Email'), 'root@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'rootpass123');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('heading', { name: 'Venues' })).toBeInTheDocument();
    expect(await screen.findByText('Campus A')).toBeInTheDocument();
  });
});

describe('venues', () => {
  it('lists venues with admin counts and an archived badge', async () => {
    routeFetch({ ...base, 'GET /api/system/venues': jsonResponse(200, { venues: [venue(), venue({ id: 'v2', name: 'Fest', type: 'event', archived: true, adminCount: 0, areaCount: 1 })] }) });
    renderApp('/system');
    expect(await screen.findByText('Campus A')).toBeInTheDocument();
    expect(screen.getByText(/College · 1 active admin · 2 areas/)).toBeInTheDocument();
    expect(screen.getByText(/Event · 0 active admins · 1 area$/)).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore Fest' })).toBeInTheDocument();
  });

  it('validates, then creates a venue and reloads the list', async () => {
    let venues = [];
    const fetchMock = routeFetch({
      ...base,
      'GET /api/system/venues': () => jsonResponse(200, { venues }),
      'POST /api/system/venues': () => {
        venues = [venue({ name: 'Fest 2027', type: 'event' })];
        return jsonResponse(201, { venue: venues[0] });
      },
    });
    renderApp('/system');
    expect(await screen.findByText('There are no venues yet.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New venue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create venue' }));
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Venue name'), ' Fest 2027 ');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'event');
    await userEvent.click(screen.getByRole('button', { name: 'Create venue' }));
    expect(await screen.findByText('Fest 2027')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/system/venues')).toEqual({ name: 'Fest 2027', type: 'event', description: '' });
  });

  it('shows the server error for a duplicate name', async () => {
    routeFetch({ ...base, 'GET /api/system/venues': jsonResponse(200, { venues: [] }), 'POST /api/system/venues': jsonResponse(409, { error: 'A venue with this name already exists' }) });
    renderApp('/system');
    await userEvent.click(await screen.findByRole('button', { name: 'New venue' }));
    await userEvent.type(screen.getByLabelText('Venue name'), 'Campus A');
    await userEvent.click(screen.getByRole('button', { name: 'Create venue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A venue with this name already exists');
  });

  it('edits and archives a venue', async () => {
    const fetchMock = routeFetch({
      ...base,
      'GET /api/system/venues': jsonResponse(200, { venues: [venue()] }),
      'PATCH /api/system/venues/v1': jsonResponse(200, { venue: venue({ name: 'Campus Alpha' }) }),
      'POST /api/system/venues/v1/archive': jsonResponse(200, { venue: venue({ archived: true }) }),
    });
    renderApp('/system');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Campus A' }));
    const name = screen.getByLabelText('Venue name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Campus Alpha');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(bodyOf(fetchMock, 'PATCH', '/api/system/venues/v1')).toMatchObject({ name: 'Campus Alpha', type: 'college' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Archive Campus A' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, o]) => o?.method === 'POST' && u.endsWith('/venues/v1/archive'))).toBe(true));
  });
});

describe('admins', () => {
  const routes = (over = {}) => ({
    ...base,
    'GET /api/system/admins': paged([admin()]),
    'GET /api/system/venues': jsonResponse(200, { venues: [venue(), venue({ id: 'v2', name: 'Campus B' }), venue({ id: 'v3', name: 'Old', archived: true })] }),
    ...over,
  });

  it('lists admins with their venue', async () => {
    routeFetch(routes());
    renderApp('/system/admins');
    expect(await screen.findByText('Ada')).toBeInTheDocument();
    expect(screen.getByText('ada@example.com · Campus A')).toBeInTheDocument();
  });

  it('creates an admin for an active venue, validating first, and never offers archived venues', async () => {
    const fetchMock = routeFetch(routes({ 'POST /api/system/admins': jsonResponse(201, { admin: admin({ id: 'a2', name: 'Ben' }) }) }));
    renderApp('/system/admins');
    await userEvent.click(await screen.findByRole('button', { name: 'New admin' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create admin' }));
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();
    const options = within(screen.getByLabelText('Venue')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Campus A', 'Campus B']);
    await userEvent.type(screen.getByLabelText('Name'), 'Ben');
    await userEvent.type(screen.getByLabelText('Email'), 'ben@example.com');
    await userEvent.type(screen.getByLabelText('Temporary password'), 'temp-pass-1');
    await userEvent.selectOptions(screen.getByLabelText('Venue'), 'v2');
    await userEvent.click(screen.getByRole('button', { name: 'Create admin' }));
    await waitFor(() => expect(bodyOf(fetchMock, 'POST', '/api/system/admins')).toEqual({ name: 'Ben', email: 'ben@example.com', password: 'temp-pass-1', venueId: 'v2' }));
  });

  it('assigns an admin to another venue', async () => {
    const fetchMock = routeFetch(routes({ 'POST /api/system/admins/a1/assign': jsonResponse(200, { admin: admin({ venueId: 'v2', venueName: 'Campus B' }) }) }));
    renderApp('/system/admins');
    await userEvent.click(await screen.findByRole('button', { name: 'Change venue for Ada' }));
    await userEvent.selectOptions(screen.getByLabelText('Venue for Ada'), 'v2');
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(bodyOf(fetchMock, 'POST', '/api/system/admins/a1/assign')).toEqual({ venueId: 'v2' }));
  });

  it('warns when this is the last active admin and only continues after "Continue anyway"', async () => {
    let calls = 0;
    const fetchMock = routeFetch(
      routes({
        'POST /api/system/admins/a1/disable': (options) => {
          calls += 1;
          return JSON.parse(options.body).confirm
            ? jsonResponse(200, { admin: admin({ disabled: true }) })
            : jsonResponse(409, { error: 'This is the last active admin of the venue. Send confirm: true to continue.', details: [{ path: 'confirm', message: 'last_admin' }] });
        },
      }),
    );
    renderApp('/system/admins');
    await userEvent.click(await screen.findByRole('button', { name: 'Disable Ada' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('last active admin');
    expect(calls).toBe(1);
    await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
    await waitFor(() => expect(calls).toBe(2));
    expect(bodyOf(fetchMock, 'POST', '/api/system/admins/a1/disable')).toEqual({ confirm: true });
  });

  it('enables a disabled admin', async () => {
    const fetchMock = routeFetch(routes({ 'GET /api/system/admins': paged([admin({ disabled: true })]), 'POST /api/system/admins/a1/enable': jsonResponse(200, { admin: admin() }) }));
    renderApp('/system/admins');
    expect(await screen.findByText('Disabled')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enable Ada' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, o]) => o?.method === 'POST' && u.endsWith('/admins/a1/enable'))).toBe(true));
  });

  it('resets a password only when it is long enough, and says the admin was signed out', async () => {
    const fetchMock = routeFetch(routes({ 'POST /api/system/admins/a1/password': jsonResponse(200, { ok: true }) }));
    renderApp('/system/admins');
    await userEvent.click(await screen.findByRole('button', { name: 'Reset password for Ada' }));
    const set = screen.getByRole('button', { name: 'Set password' });
    expect(set).toBeDisabled();
    await userEvent.type(screen.getByLabelText('New password for Ada'), 'brand-new-pass-1');
    await userEvent.click(set);
    expect(await screen.findByText(/signed out everywhere/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/system/admins/a1/password')).toEqual({ password: 'brand-new-pass-1' });
  });

  it('asks for a venue first when none is active', async () => {
    routeFetch(routes({ 'GET /api/system/venues': jsonResponse(200, { venues: [] }) }));
    renderApp('/system/admins');
    expect(await screen.findByText(/Create a venue first/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New admin' })).not.toBeInTheDocument();
  });
});

describe('audit log', () => {
  it('shows who did what to whom', async () => {
    routeFetch({ ...base, 'GET /api/system/audit': paged([{ id: 'e1', at: '2026-03-02T09:00:00.000Z', action: 'admin_created', actor: 'Root', targetType: 'user', target: 'Ben', note: 'venue Campus B' }]) });
    renderApp('/system/audit');
    expect(await screen.findByText('Created an admin: Ben')).toBeInTheDocument();
    expect(screen.getByText(/Root ·/)).toBeInTheDocument();
    expect(screen.getByText('venue Campus B')).toBeInTheDocument();
  });
});
