import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleCategories, sampleReport, sampleUser, sampleVenue } from '../test-utils.jsx';

const base = {
  'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
  'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }),
  'GET /api/reports/categories': jsonResponse(200, { categories: sampleCategories }),
  'GET /api/reports/r1': jsonResponse(200, { report: sampleReport }),
};

const signals = (over = {}) => [
  { name: 'image', available: true, value: 88, weight: 0.4, ...over.image },
  { name: 'location', available: true, value: 75, weight: 0.35 },
  { name: 'text', available: true, value: 52, weight: 0.25, ...over.text },
];
const candidate = (over = {}) => ({
  id: 'f1',
  kind: 'found',
  category: 'phone',
  description: 'Black smartphone, cracked screen',
  imageUrl: 'https://img.test/f1.jpg',
  imageUrls: ['https://img.test/f1.jpg'],
  occurredAt: '2026-03-02T09:00:00.000Z',
  areaName: 'Library',
  zoneName: 'Ground Floor',
  ...over,
});
const match = (over = {}) => ({
  report: candidate(over.report),
  score: 82,
  label: 'strong',
  reasons: ['The photos look very similar', 'Reported in the same area'],
  signals: signals(),
  ...over,
  ...(over.report ? { report: candidate(over.report) } : {}),
});
const meta = (over = {}) => ({ kind: 'lost', considered: 2, stillAnalysing: 0, yourReportAnalysed: true, calibration: {}, ...over });
const withMatches = (body, status = 200) => routeFetch({ ...base, 'GET /api/reports/r1/matches': jsonResponse(status, body) });

beforeEach(() => localStorage.setItem('lf_token', 'saved-token'));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('flagging a listing', () => {
  const flagFetch = (response) =>
    routeFetch({ ...base, 'GET /api/reports/r1/matches': jsonResponse(200, { matches: [match()], meta: meta() }), 'POST /api/flags': response });

  it('sends the reason and thanks the user without saying what happens next', async () => {
    const fetchMock = flagFetch(jsonResponse(201, { ok: true }));
    renderApp('/reports/r1/matches');
    await userEvent.click(await screen.findByRole('button', { name: 'Report a problem with this listing' }));
    await userEvent.selectOptions(screen.getByLabelText('What is wrong with this listing?'), 'spam_or_fake');
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/administrators will take a look/)).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url, o]) => o?.method === 'POST' && url.endsWith('/api/flags'));
    expect(JSON.parse(call[1].body)).toEqual({ reportId: 'f1', reason: 'spam_or_fake' });
  });

  it('treats "already reported" as done, and shows other errors', async () => {
    flagFetch(jsonResponse(409, { error: 'You have already reported this item' }));
    renderApp('/reports/r1/matches');
    await userEvent.click(await screen.findByRole('button', { name: 'Report a problem with this listing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/administrators will take a look/)).toBeInTheDocument();
  });

  it('shows the server message when the account is restricted', async () => {
    flagFetch(jsonResponse(403, { error: 'Your account is restricted from filing reports, claims or flags at this venue.' }));
    renderApp('/reports/r1/matches');
    await userEvent.click(await screen.findByRole('button', { name: 'Report a problem with this listing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('restricted');
    expect(screen.getByRole('button', { name: 'Send report' })).toBeEnabled();
  });
});

describe('matches page', () => {
  it('is reachable from an active report', async () => {
    withMatches({ matches: [], meta: meta() });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('link', { name: 'See possible matches' }));
    expect(await screen.findByRole('heading', { name: 'Possible matches' })).toBeInTheDocument();
  });

  it('is not offered for a report that is not active', async () => {
    routeFetch({ ...base, 'GET /api/reports/r1': jsonResponse(200, { report: { ...sampleReport, status: 'closed' } }) });
    renderApp('/reports/r1');
    expect(await screen.findByText(/Lost · Withdrawn/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See possible matches' })).not.toBeInTheDocument();
  });

  it('shows a loading message, then ranked cards in the order the server gave', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const body = {
      matches: [match(), match({ score: 41, label: 'weak', reasons: ['The photos do not look alike'], report: { id: 'f2', description: 'White Samsung', imageUrl: null, imageUrls: [], zoneName: null } })],
      meta: meta(),
    };
    routeFetch({ ...base, 'GET /api/reports/r1/matches': () => gate.then(() => jsonResponse(200, body)) });
    renderApp('/reports/r1/matches');
    expect(await screen.findByText(/Looking for matches/)).toBeInTheDocument();
    release();
    expect(await screen.findAllByRole('heading', { level: 2 })).toHaveLength(2);
    const [first, second] = screen.getAllByRole('listitem').filter((li) => li.querySelector('h2'));
    expect(within(first).getByText('Strong match')).toBeInTheDocument();
    expect(within(first).getByText('82% fit')).toBeInTheDocument();
    expect(within(first).getByText('Black smartphone, cracked screen')).toBeInTheDocument();
    expect(within(first).getByText(/Library, Ground Floor/)).toBeInTheDocument();
    expect(within(first).getByText('The photos look very similar')).toBeInTheDocument();
    expect(within(first).getByRole('img')).toHaveAttribute('src', 'https://img.test/f1.jpg');
    expect(within(second).getByText('Weak match')).toBeInTheDocument();
    expect(within(second).getByText('No photo')).toBeInTheDocument();
    expect(within(second).getByText(/^Library$|Library ·/)).toBeInTheDocument();
  });

  it('explains the scoring, marking a signal that has no data', async () => {
    withMatches({
      matches: [match({ signals: signals({ image: { available: false, value: null } }) })],
      meta: meta(),
    });
    renderApp('/reports/r1/matches');
    expect(await screen.findByText('How this was scored')).toBeInTheDocument();
    expect(screen.getByText('Not available')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText(/weight 40%/)).toBeInTheDocument();
  });

  it('shows no private details or coordinates, and no claim button when matching a found report', async () => {
    withMatches({ matches: [match()], meta: meta({ kind: 'found' }) });
    renderApp('/reports/r1/matches');
    await screen.findByText('Strong match');
    expect(screen.queryByRole('button', { name: /claim/i })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/private|lat|lng/i);
  });

  it('shows the right empty state when nobody has filed anything, and when nothing is close', async () => {
    withMatches({ matches: [], meta: meta({ considered: 0 }) });
    const { unmount } = renderApp('/reports/r1/matches');
    expect(await screen.findByText('No likely matches yet.')).toBeInTheDocument();
    expect(screen.getByText(/Nobody has filed a matching report/)).toBeInTheDocument();
    unmount();
    withMatches({ matches: [], meta: meta({ considered: 5 }) });
    renderApp('/reports/r1/matches');
    expect(await screen.findByText(/do not look close enough/)).toBeInTheDocument();
  });

  it('tells the user when their own report has not been analysed, and can retry', async () => {
    let calls = 0;
    routeFetch({
      ...base,
      'GET /api/reports/r1/matches': () => {
        calls += 1;
        return jsonResponse(200, { matches: [], meta: meta({ yourReportAnalysed: calls > 1 }) });
      },
    });
    renderApp('/reports/r1/matches');
    expect(await screen.findByText(/could not analyse your report/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/could not analyse your report/)).not.toBeInTheDocument());
  });

  it('mentions reports that are still being analysed', async () => {
    withMatches({ matches: [], meta: meta({ stillAnalysing: 3 }) });
    renderApp('/reports/r1/matches');
    expect(await screen.findByText(/3 recent reports are/)).toBeInTheDocument();
  });

  it('shows the error with a working retry when the matching service is down', async () => {
    let calls = 0;
    routeFetch({
      ...base,
      'GET /api/reports/r1/matches': () => {
        calls += 1;
        return calls === 1
          ? jsonResponse(503, { error: 'The matching service is unavailable. Please try again shortly.' })
          : jsonResponse(200, { matches: [match()], meta: meta() });
      },
    });
    renderApp('/reports/r1/matches');
    expect(await screen.findByRole('alert')).toHaveTextContent(/matching service is unavailable/);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Strong match')).toBeInTheDocument();
  });

  it('shows the server message without a retry for a report that is not active', async () => {
    withMatches({ error: 'Matches are only available for active reports' }, 409);
    renderApp('/reports/r1/matches');
    expect(await screen.findByRole('alert')).toHaveTextContent('Matches are only available for active reports');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says so when the report does not exist', async () => {
    withMatches({ error: 'Report not found' }, 404);
    renderApp('/reports/r1/matches');
    expect(await screen.findByRole('alert')).toHaveTextContent('This report could not be found.');
  });

  it('sends admins back to the home page', async () => {
    routeFetch({ ...base, 'GET /api/auth/me': jsonResponse(200, { user: { ...sampleUser, role: 'admin' } }), 'GET /api/reports/r1/matches': jsonResponse(403, { error: 'Forbidden' }) });
    renderApp('/reports/r1/matches');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Possible matches' })).not.toBeInTheDocument());
  });
});
