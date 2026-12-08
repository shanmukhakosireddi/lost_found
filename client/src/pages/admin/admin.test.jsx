import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleCategories, sampleUser, sampleVenue } from '../../test-utils.jsx';

const adminUser = { ...sampleUser, id: 'adm', name: 'Dana', role: 'admin', venueId: 'v1' };
const base = {
  'GET /api/auth/me': jsonResponse(200, { user: adminUser }),
  'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }),
  'GET /api/reports/categories': jsonResponse(200, { categories: sampleCategories }),
};
const paged = (items, over = {}) => jsonResponse(200, { items, page: 1, pageSize: 20, total: items.length, hasMore: false, ...over });
const card = { id: 'f1', kind: 'found', category: 'phone', description: 'Black phone', imageUrl: null, occurredAt: '2026-03-02T09:00:00.000Z', areaName: 'Library', zoneName: null };
const detail = (over = {}) => ({
  id: 'c1',
  status: 'inconclusive',
  createdAt: '2026-03-03T10:00:00.000Z',
  updatedAt: '2026-03-03T10:00:00.000Z',
  claimant: { id: 'u9', name: 'Mallory', history: { total: 3, verified: 0, rejected: 2, withdrawn: 1 } },
  finder: { id: 'u2', name: 'Bob' },
  foundReport: { ...card, privateDetails: 'Dog on lock screen, IMEI 4417' },
  lostReport: { ...card, id: 'r1', kind: 'lost' },
  rounds: [
    { kind: 'predefined', questions: ['What is on the lock screen?'], answers: ['A cat'] },
    { kind: 'admin', questions: ['What colour is the case?'], answers: null },
  ],
  aiAssessment: {
    outcome: 'inconclusive',
    reason: 'exhausted',
    model: 'm',
    facts: [
      { text: 'Dog on lock screen', status: 'contradicted', quote: 'A cat' },
      { text: 'IMEI 4417', status: 'not_addressed', quote: null },
    ],
  },
  infoRequestsLeft: 2,
  decision: null,
  ...over,
});
const bodyOf = (fetchMock, method, suffix) => {
  const call = fetchMock.mock.calls.find(([url, o]) => o?.method === method && url.endsWith(suffix));
  return call && JSON.parse(call[1].body);
};

beforeEach(() => localStorage.setItem('lf_token', 'saved-token'));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('getting in', () => {
  it('sends a regular user away from the admin area', async () => {
    routeFetch({ ...base, 'GET /api/auth/me': jsonResponse(200, { user: sampleUser }), 'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }) });
    renderApp('/admin/claims');
    expect(await screen.findByRole('heading', { name: /Hello, Asha/ })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Administration' })).not.toBeInTheDocument();
  });

  it('lands an admin on the dashboard after signing in, and offers it on the home page', async () => {
    localStorage.clear();
    routeFetch({
      ...base,
      'POST /api/auth/login': jsonResponse(200, { token: 't', user: adminUser }),
      'GET /api/admin/overview': jsonResponse(200, { reports: { lost: { active: 1, claimed: 0, closed: 0, recovered: 0 }, found: { active: 2, claimed: 0, closed: 0, recovered: 0 } }, claims: { inconclusive: 1 }, awaitingReview: 1, openFlags: 0, restrictedUsers: 0 }),
    });
    renderApp('/login');
    await userEvent.type(await screen.findByLabelText(/email/i), 'dana@example.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'longpassword');
    await userEvent.click(screen.getByRole('button', { name: /sign in|log in/i }));
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
  });

  it('shows the admin link on the home page', async () => {
    routeFetch(base);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Open the admin dashboard' })).toHaveAttribute('href', '/admin');
  });
});

describe('overview', () => {
  const overview = { reports: { lost: { active: 4, claimed: 1, closed: 0, recovered: 0 }, found: { active: 3, claimed: 1, closed: 2, recovered: 0 } }, claims: { inconclusive: 2, verified: 1 }, awaitingReview: 2, openFlags: 5, restrictedUsers: 1 };

  it('shows what needs attention', async () => {
    routeFetch({ ...base, 'GET /api/admin/overview': jsonResponse(200, overview) });
    renderApp('/admin');
    const attention = await screen.findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByRole('link', { name: /Claims awaiting review/ })).toHaveTextContent('2');
    expect(within(attention).getByRole('link', { name: /Open flags/ })).toHaveTextContent('5');
    expect(screen.getByRole('link', { name: /Lost, active/ })).toHaveTextContent('4');
  });

  it('shows an error with a retry', async () => {
    let first = true;
    routeFetch({ ...base, 'GET /api/admin/overview': () => (first ? ((first = false), jsonResponse(500, { error: 'Something broke' })) : jsonResponse(200, overview)) });
    renderApp('/admin');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Needs attention' })).toBeInTheDocument();
  });
});

describe('the claim queue', () => {
  const row = { id: 'c1', status: 'inconclusive', createdAt: '2026-03-03T10:00:00.000Z', updatedAt: '2026-03-03T10:00:00.000Z', claimantName: 'Mallory', report: card, ai: { outcome: 'inconclusive', supported: 1, contradicted: 1, total: 3 } };

  it('lists claims waiting for review and opens one', async () => {
    routeFetch({ ...base, 'GET /api/admin/claims': paged([row]), 'GET /api/admin/claims/c1': jsonResponse(200, { claim: detail() }) });
    renderApp('/admin/claims');
    const link = await screen.findByRole('link', { name: /Mallory/ });
    expect(link).toHaveTextContent('AI: 1/3 supported, 1 contradicted');
    await userEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  });

  it('shows an empty state per queue and switches queues', async () => {
    const seen = [];
    routeFetch({ ...base, 'GET /api/admin/claims': (o, url) => (seen.push(url.search), paged([])) });
    renderApp('/admin/claims');
    expect(await screen.findByText('No claims are waiting for review.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Waiting for the claimant' }));
    expect(await screen.findByText('No claimant is being asked for more information.')).toBeInTheDocument();
    expect(seen.at(-1)).toContain('queue=awaiting');
  });

  it('pages through results', async () => {
    routeFetch({ ...base, 'GET /api/admin/claims': (o, url) => (url.searchParams.get('page') === '2' ? paged([{ ...row, id: 'c2', claimantName: 'Second' }], { page: 2 }) : paged([row], { hasMore: true })) });
    renderApp('/admin/claims');
    await userEvent.click(await screen.findByRole('button', { name: 'Older →' }));
    expect(await screen.findByRole('link', { name: /Second/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '← Newer' })).toBeEnabled();
  });
});

describe('reviewing a claim', () => {
  const open = (extra = {}, claim = detail()) => {
    const fetchMock = routeFetch({ ...base, 'GET /api/admin/claims/c1': jsonResponse(200, { claim }), ...extra });
    renderApp('/admin/claims/c1');
    return fetchMock;
  };

  it('shows the private details and the evidence, labelled for administrators', async () => {
    open();
    expect(await screen.findByText(/visible to administrators only/i)).toBeInTheDocument();
    expect(screen.getByText('Dog on lock screen, IMEI 4417')).toBeInTheDocument();
    const ai = screen.getByRole('region', { name: 'AI suggestion' });
    expect(within(ai).getByText('AI suggestion, not a verdict')).toBeInTheDocument();
    expect(within(ai).getByText(/Contradicted/)).toHaveTextContent('claimant wrote “A cat”');
    expect(screen.getByText(/rejected 2/)).toBeInTheDocument();
    expect(screen.getByText('Not answered yet')).toBeInTheDocument();
  });

  it('needs a written note before approving, then shows the result', async () => {
    const fetchMock = open({
      'POST /api/admin/claims/c1/decision': jsonResponse(200, { claim: detail({ status: 'verified', decision: { outcome: 'verified', note: 'Serial matched', at: '2026-03-04T10:00:00.000Z', by: 'Dana' } }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve this claim' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve claim' }));
    expect(await screen.findByText('Please write a reason')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/decision')).toBeUndefined();

    await userEvent.type(screen.getByLabelText(/Why are you approving/), 'Serial matched');
    await userEvent.click(screen.getByRole('button', { name: 'Approve claim' }));
    expect(await screen.findByText(/Approved by Dana/)).toHaveTextContent('Note: Serial matched');
    expect(bodyOf(fetchMock, 'POST', '/decision')).toEqual({ outcome: 'verified', note: 'Serial matched' });
    expect(screen.queryByRole('button', { name: 'Approve this claim' })).not.toBeInTheDocument();
  });

  it('rejects with a note', async () => {
    const fetchMock = open({
      'POST /api/admin/claims/c1/decision': jsonResponse(200, { claim: detail({ status: 'rejected', decision: { outcome: 'rejected', note: 'No match', at: '2026-03-04T10:00:00.000Z', by: 'Dana' } }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Reject this claim' }));
    await userEvent.type(screen.getByLabelText(/Why are you rejecting/), 'No match');
    await userEvent.click(screen.getByRole('button', { name: 'Reject claim' }));
    expect(await screen.findByText(/Rejected by Dana/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/decision')).toEqual({ outcome: 'rejected', note: 'No match' });
  });

  it('shows the server message when the claim was already decided, and keeps the buttons', async () => {
    open({ 'POST /api/admin/claims/c1/decision': jsonResponse(409, { error: 'This claim was already decided' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Approve this claim' }));
    await userEvent.type(screen.getByLabelText(/Why are you approving/), 'ok');
    await userEvent.click(screen.getByRole('button', { name: 'Approve claim' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This claim was already decided');
    expect(screen.getByRole('button', { name: 'Approve claim' })).toBeEnabled();
  });

  it('asks the claimant for more information', async () => {
    const fetchMock = open({
      'POST /api/admin/claims/c1/info-request': jsonResponse(200, { claim: detail({ status: 'answering', infoRequestsLeft: 1 }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: /Ask for more information \(2 left\)/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Send to the claimant' }));
    expect(await screen.findByText('Write at least one question')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Question 1'), 'Any stickers?');
    await userEvent.click(screen.getByRole('button', { name: 'Add another question' }));
    await userEvent.type(screen.getByLabelText('Question 2'), 'Which case?');
    await userEvent.click(screen.getByRole('button', { name: 'Send to the claimant' }));
    await screen.findByText(/Waiting for the claimant to answer/);
    expect(bodyOf(fetchMock, 'POST', '/info-request')).toEqual({ questions: ['Any stickers?', 'Which case?'] });
  });

  it('stops offering questions once the limit is used', async () => {
    open({}, detail({ infoRequestsLeft: 0 }));
    expect(await screen.findByText(/No more questions can be asked/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask for more information/ })).not.toBeInTheDocument();
  });

  it('offers no decision on a claim that is not under review', async () => {
    open({}, detail({ status: 'answering' }));
    expect(await screen.findByText(/Waiting for the claimant to answer/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Decision' })).not.toBeInTheDocument();
  });

  it('says so when the claim is not in this venue', async () => {
    routeFetch({ ...base, 'GET /api/admin/claims/c1': jsonResponse(404, { error: 'Claim not found' }) });
    renderApp('/admin/claims/c1');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be found');
  });

  it('restricts the claimant with a reason', async () => {
    const fetchMock = open({ 'POST /api/admin/users/u9/restriction': jsonResponse(201, { restriction: { userId: 'u9' } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Restrict Mallory' }));
    await userEvent.type(screen.getByLabelText(/Why restrict Mallory/), 'Fake claims');
    await userEvent.click(screen.getByRole('button', { name: 'Restrict' }));
    expect(await screen.findByText('Mallory is restricted.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/restriction')).toEqual({ reason: 'Fake claims' });
  });
});

describe('reports', () => {
  const r = (over = {}) => ({
    id: 'r5',
    kind: 'found',
    category: 'phone',
    description: 'Black phone',
    imageUrl: null,
    status: 'active',
    removedByAdmin: false,
    occurredAt: '2026-03-02T09:00:00.000Z',
    createdAt: '2026-03-02T09:00:00.000Z',
    owner: { id: 'u2', name: 'Bob' },
    location: { areaName: 'Library', zoneName: null, landmark: '', coordinates: null },
    openFlags: 2,
    ...over,
  });

  it('filters, and shows an empty state', async () => {
    const seen = [];
    routeFetch({ ...base, 'GET /api/admin/reports': (o, url) => (seen.push(url.search), paged(url.searchParams.get('kind') === 'lost' ? [] : [r()])) });
    renderApp('/admin/reports');
    expect(await screen.findByText(/2 open flags/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'lost');
    expect(await screen.findByText('No reports match these filters.')).toBeInTheDocument();
    expect(seen.at(-1)).toContain('kind=lost');
  });

  it('takes a report down with a reason and refreshes', async () => {
    let down = false;
    const fetchMock = routeFetch({
      ...base,
      'GET /api/admin/reports': () => paged([down ? r({ status: 'closed', removedByAdmin: true, openFlags: 0 }) : r()]),
      'POST /api/admin/reports/r5/takedown': () => ((down = true), jsonResponse(200, { report: r({ status: 'closed' }) })),
    });
    renderApp('/admin/reports');
    await userEvent.click(await screen.findByRole('button', { name: 'Take down' }));
    // the row's own button is replaced by the form, whose submit has the same name
    await userEvent.click(screen.getByRole('button', { name: 'Take down' }));
    expect(await screen.findByText('Please write a reason')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Why take this report down/), 'Not a real item');
    await userEvent.click(screen.getByRole('button', { name: 'Take down' }));
    expect(await screen.findByText(/taken down by an administrator/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/takedown')).toEqual({ reason: 'Not a real item' });
  });
});

describe('flags', () => {
  const flag = { id: 'fl1', reason: 'spam_or_fake', note: 'looks odd', status: 'open', by: 'Carol', createdAt: '2026-03-05T09:00:00.000Z', resolutionNote: '', report: { id: 'r5', kind: 'found', category: 'phone', description: 'Black phone', status: 'active', owner: { id: 'u2', name: 'Bob' } } };

  it('shows open flags and dismisses one with a note', async () => {
    let resolved = false;
    const fetchMock = routeFetch({
      ...base,
      'GET /api/admin/flags': () => paged(resolved ? [] : [flag]),
      'POST /api/admin/flags/fl1/resolve': () => ((resolved = true), jsonResponse(200, { flag: { id: 'fl1', status: 'dismissed' } })),
    });
    renderApp('/admin/flags');
    expect(await screen.findByText('Spam or fake')).toBeInTheDocument();
    expect(screen.getByText(/Flagged by Carol/)).toHaveTextContent('looks odd');
    await userEvent.type(screen.getByLabelText(/Note \(optional\)/), 'Seems fine');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('No flags need attention.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/resolve')).toEqual({ outcome: 'dismissed', note: 'Seems fine' });
  });

  it('shows the server error when resolving fails', async () => {
    routeFetch({ ...base, 'GET /api/admin/flags': paged([flag]), 'POST /api/admin/flags/fl1/resolve': jsonResponse(409, { error: 'This flag was already resolved' }) });
    renderApp('/admin/flags');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as dealt with' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already resolved');
  });
});

describe('restrictions', () => {
  it('lists restricted people and lifts a restriction', async () => {
    let lifted = false;
    routeFetch({
      ...base,
      'GET /api/admin/restrictions': () => jsonResponse(200, { restrictions: lifted ? [] : [{ userId: 'u9', name: 'Mallory', reason: 'Fake claims', at: '2026-03-05T09:00:00.000Z' }] }),
      'DELETE /api/admin/users/u9/restriction': () => ((lifted = true), jsonResponse(200, { ok: true })),
    });
    renderApp('/admin/people');
    expect(await screen.findByText('Mallory')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Lift restriction' }));
    expect(await screen.findByText('Nobody is restricted at this venue.')).toBeInTheDocument();
  });
});

describe('audit log', () => {
  it('lists actions in plain words, and handles an empty log', async () => {
    routeFetch({
      ...base,
      'GET /api/admin/audit': paged([{ id: 'e1', at: '2026-03-05T09:00:00.000Z', admin: 'Dana', action: 'claim_approved', targetType: 'claim', targetId: 'c1', note: 'Serial matched' }]),
    });
    renderApp('/admin/audit');
    expect(await screen.findByText('Approved a claim')).toBeInTheDocument();
    expect(screen.getByText('Serial matched')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    routeFetch({ ...base, 'GET /api/admin/audit': paged([]) });
    renderApp('/admin/audit');
    expect(await screen.findByText(/No administrator actions have been recorded/)).toBeInTheDocument();
  });
});

describe('venue editor', () => {
  const venue = { ...sampleVenue, areas: [{ ...sampleVenue.areas[0], coordinates: null }] };

  it('adds an area and shows it', async () => {
    const fetchMock = routeFetch({
      ...base,
      'GET /api/venues/v1': jsonResponse(200, { venue }),
      'POST /api/venues/v1/areas': jsonResponse(201, { venue: { ...venue, areas: [...venue.areas, { id: 'a9', name: 'Canteen', coordinates: { lat: 12.5, lng: 77.5 }, nearbyAreaIds: [], archived: false, zones: [] }] } }),
    });
    renderApp('/admin/venue');
    await screen.findByText('Library');
    await userEvent.type(screen.getByLabelText('Area name'), 'Canteen');
    await userEvent.type(screen.getByLabelText(/Latitude/), '12.5');
    await userEvent.type(screen.getByLabelText(/Longitude/), '77.5');
    await userEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(await screen.findByText('Canteen')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/areas')).toEqual({ name: 'Canteen', coordinates: { lat: 12.5, lng: 77.5 } });
  });

  it('asks for both coordinates or neither', async () => {
    routeFetch({ ...base, 'GET /api/venues/v1': jsonResponse(200, { venue }) });
    renderApp('/admin/venue');
    await screen.findByText('Library');
    await userEvent.type(screen.getByLabelText('Area name'), 'Canteen');
    await userEvent.type(screen.getByLabelText(/Latitude/), '12.5');
    expect(screen.getByText('Give both latitude and longitude, or neither.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add area' })).toBeDisabled();
  });

  it('shows the server error when an edit is refused', async () => {
    routeFetch({ ...base, 'GET /api/venues/v1': jsonResponse(200, { venue }), 'DELETE /api/venues/v1/areas/a1': jsonResponse(500, { error: 'Something broke' }) });
    renderApp('/admin/venue');
    await userEvent.click(await screen.findByRole('button', { name: 'Archive area' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Something broke'));
  });
});

describe('handovers that did not finish', () => {
  const row = { id: 'c1', verifiedAt: '2026-02-20T10:00:00.000Z', daysWaiting: 12, claimantName: 'Alice', finderName: 'Bob', claimantConfirmed: false, finderConfirmed: true, report: card };

  it('lists them with who confirmed, and an empty state', async () => {
    routeFetch({ ...base, 'GET /api/admin/handovers': paged([row]) });
    renderApp('/admin/handovers');
    expect(await screen.findByText(/Finder Bob \(confirmed\) · Owner Alice \(not confirmed\) · waiting 12 days/)).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    routeFetch({ ...base, 'GET /api/admin/handovers': paged([]) });
    renderApp('/admin/handovers');
    expect(await screen.findByText('No handovers are waiting too long.')).toBeInTheDocument();
  });

  it('marks one as recovered, with a reason, and refreshes the list', async () => {
    let done = false;
    const fetchMock = routeFetch({
      ...base,
      'GET /api/admin/handovers': () => paged(done ? [] : [row]),
      'POST /api/admin/claims/c1/handover': () => ((done = true), jsonResponse(200, { claim: {} })),
    });
    renderApp('/admin/handovers');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as recovered' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark as recovered' }));
    expect(await screen.findByText('Please write a reason')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/How do you know it was returned/), 'Seen at the desk');
    await userEvent.click(screen.getByRole('button', { name: 'Mark as recovered' }));
    expect(await screen.findByText('No handovers are waiting too long.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/handover')).toEqual({ action: 'recovered', note: 'Seen at the desk' });
  });

  it('reopens one, and shows the server message when it fails', async () => {
    routeFetch({ ...base, 'GET /api/admin/handovers': paged([row]), 'POST /api/admin/claims/c1/handover': jsonResponse(409, { error: 'This handover was already completed' }) });
    renderApp('/admin/handovers');
    await userEvent.click(await screen.findByRole('button', { name: 'Put the item back on the board' }));
    await userEvent.type(screen.getByLabelText(/Why reopen/), 'Cannot reach the finder');
    await userEvent.click(screen.getByRole('button', { name: 'Reopen the item' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already completed');
  });
});
