import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleCategories, sampleReport, sampleUser, sampleVenue } from '../test-utils.jsx';

const base = {
  'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
  'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }),
  'GET /api/reports/categories': jsonResponse(200, { categories: sampleCategories }),
};

const card = {
  id: 'f1',
  kind: 'found',
  category: 'phone',
  description: 'Black smartphone, cracked screen',
  imageUrl: 'https://img.test/f1.jpg',
  imageUrls: ['https://img.test/f1.jpg'],
  occurredAt: '2026-03-02T09:00:00.000Z',
  areaName: 'Library',
  zoneName: null,
};
const QUESTIONS = ['What is on the lock screen?', 'Describe any marks.'];
const claim = (over = {}) => ({
  id: 'c1',
  status: 'answering',
  message: 'Answer the questions below.',
  report: card,
  rounds: [{ kind: 'predefined', questions: QUESTIONS, answers: null }],
  currentRound: 0,
  adaptiveRoundsLeft: 3,
  createdAt: '2026-03-03T10:00:00.000Z',
  ...over,
});
const withClaim = (c, extra = {}) => routeFetch({ ...base, 'GET /api/claims/c1': jsonResponse(200, { claim: c }), ...extra });
const bodyOf = (fetchMock, method, suffix) => {
  const call = fetchMock.mock.calls.find(([url, o]) => o?.method === method && url.endsWith(suffix));
  return call && JSON.parse(call[1].body);
};

beforeEach(() => localStorage.setItem('lf_token', 'saved-token'));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('starting a claim from a match', () => {
  const match = { report: card, score: 82, label: 'strong', reasons: ['The photos look very similar'], signals: [] };
  const matches = (kind) => jsonResponse(200, { matches: [match], meta: { kind, considered: 1, stillAnalysing: 0, yourReportAnalysed: true, calibration: {} } });

  it('creates the claim for the lost report and opens it', async () => {
    const fetchMock = routeFetch({
      ...base,
      'GET /api/reports/r1/matches': matches('lost'),
      'POST /api/claims': jsonResponse(201, { claim: claim() }),
      'GET /api/claims/c1': jsonResponse(200, { claim: claim() }),
    });
    renderApp('/reports/r1/matches');
    await userEvent.click(await screen.findByRole('button', { name: /claim it/i }));
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
    expect(screen.getByLabelText(QUESTIONS[0])).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/claims')).toEqual({ foundReportId: 'f1', lostReportId: 'r1' });
  });

  it('shows the server message and a way to your claims when it is refused', async () => {
    routeFetch({
      ...base,
      'GET /api/reports/r1/matches': matches('lost'),
      'POST /api/claims': jsonResponse(409, { error: 'You have already made a claim for this item' }),
    });
    renderApp('/reports/r1/matches');
    await userEvent.click(await screen.findByRole('button', { name: /claim it/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You have already made a claim for this item');
    expect(screen.getByRole('link', { name: 'See your claims' })).toHaveAttribute('href', '/claims');
    expect(screen.getByRole('button', { name: /claim it/i })).toBeEnabled(); // can still try another item
  });

  it('offers no claim button when matching a found report: owners start claims', async () => {
    routeFetch({ ...base, 'GET /api/reports/r1/matches': matches('found') });
    renderApp('/reports/r1/matches');
    await screen.findByText('Strong match');
    expect(screen.queryByRole('button', { name: /claim/i })).not.toBeInTheDocument();
  });
});

describe('claim page', () => {
  it('shows an administrator’s questions as such, and lets the claimant answer them', async () => {
    const asked = claim({
      message: 'An administrator asked for more information. Answer the questions below.',
      rounds: [
        { kind: 'predefined', questions: QUESTIONS, answers: ['A dog', 'A scratch'] },
        { kind: 'admin', questions: ['What colour is the case?'], answers: null },
      ],
      currentRound: 1,
    });
    const fetchMock = withClaim(asked, { 'POST /api/claims/c1/answers': jsonResponse(200, { claim: claim({ status: 'inconclusive', message: 'We could not confirm ownership automatically. An administrator will review your claim.', rounds: asked.rounds.map((r, i) => (i === 1 ? { ...r, answers: ['Blue'] } : r)), currentRound: null }) }) });
    renderApp('/claims/c1');
    expect(await screen.findByText('Questions from an administrator')).toBeInTheDocument();
    expect(screen.getByText(/An administrator asked for more information/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('What colour is the case?'), 'Blue');
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByText(/An administrator will review your claim/)).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/answers')).toEqual({ answers: ['Blue'] });
  });

  it('shows the item, the questions and the withdraw option', async () => {
    withClaim(claim());
    renderApp('/claims/c1');
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
    expect(screen.getByText('Black smartphone, cracked screen')).toBeInTheDocument();
    expect(screen.getByText(/Ownership claim · Waiting for your answers/)).toBeInTheDocument();
    expect(screen.getByLabelText(QUESTIONS[1])).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw this claim' })).toBeInTheDocument();
    expect(screen.getByText(/you won.t see those/i)).toBeInTheDocument();
  });

  it('will not send blank answers', async () => {
    const fetchMock = withClaim(claim());
    renderApp('/claims/c1');
    await userEvent.type(await screen.findByLabelText(QUESTIONS[0]), 'My dog');
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByText('Please answer this question')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/claims/c1/answers')).toBeUndefined();
  });

  it('sends trimmed answers and moves on to the follow-up questions', async () => {
    const next = claim({
      rounds: [
        { kind: 'predefined', questions: QUESTIONS, answers: ['My dog', 'Cracked corner'] },
        { kind: 'adaptive', questions: ['What apps are on the home screen?'], answers: null },
      ],
      currentRound: 1,
      adaptiveRoundsLeft: 2,
    });
    const fetchMock = withClaim(claim(), { 'POST /api/claims/c1/answers': jsonResponse(200, { claim: next }) });
    renderApp('/claims/c1');
    await userEvent.type(await screen.findByLabelText(QUESTIONS[0]), '  My dog  ');
    await userEvent.type(screen.getByLabelText(QUESTIONS[1]), 'Cracked corner');
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByLabelText('What apps are on the home screen?')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/claims/c1/answers')).toEqual({ answers: ['My dog', 'Cracked corner'] });
    // the first round is now read-only, showing what was answered
    expect(screen.getByText('My dog')).toBeInTheDocument();
    expect(screen.queryByLabelText(QUESTIONS[0])).not.toBeInTheDocument();
    expect(screen.getByText('Follow-up 1')).toBeInTheDocument();
  });

  it('shows a busy state while the answers are checked', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    withClaim(claim(), { 'POST /api/claims/c1/answers': () => gate.then(() => jsonResponse(200, { claim: claim({ status: 'rejected', message: 'We could not verify that this item is yours.', currentRound: null, rounds: [{ kind: 'predefined', questions: QUESTIONS, answers: ['a', 'b'] }] }) })) });
    renderApp('/claims/c1');
    await userEvent.type(await screen.findByLabelText(QUESTIONS[0]), 'a');
    await userEvent.type(screen.getByLabelText(QUESTIONS[1]), 'b');
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByRole('button', { name: 'Checking your answers…' })).toBeDisabled();
    expect(screen.getByText('This can take up to a minute.')).toBeInTheDocument();
    release();
    expect(await screen.findByText('We could not verify that this item is yours.')).toBeInTheDocument();
  });

  it.each([
    ['verified', "Your answers matched the finder's details. You can now chat with the finder to arrange the handover.", 'Verified'],
    ['inconclusive', 'We could not confirm ownership automatically. An administrator will review your claim.', 'Under review'],
    ['rejected', 'We could not verify that this item is yours.', 'Not verified'],
  ])('shows the %s outcome without any detail about why', async (status, message, label) => {
    const done = claim({ status, message, currentRound: null, rounds: [{ kind: 'predefined', questions: QUESTIONS, answers: ['a', 'b'] }] });
    withClaim(done);
    renderApp('/claims/c1');
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Ownership claim · ${label}`))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit answers' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw this claim' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/contradict|supported|private detail match/i);
  });

  it('keeps what was typed and shows the error when submitting fails', async () => {
    withClaim(claim(), { 'POST /api/claims/c1/answers': jsonResponse(503, { error: 'The matching service is unavailable. Please try again shortly.' }) });
    renderApp('/claims/c1');
    await userEvent.type(await screen.findByLabelText(QUESTIONS[0]), 'My dog');
    await userEvent.type(screen.getByLabelText(QUESTIONS[1]), 'Cracked');
    await userEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/matching service is unavailable/);
    expect(screen.getByLabelText(QUESTIONS[0])).toHaveValue('My dog');
    expect(screen.getByRole('button', { name: 'Submit answers' })).toBeEnabled();
  });

  it('withdraws after a confirmation step', async () => {
    const fetchMock = withClaim(claim(), {
      'DELETE /api/claims/c1': jsonResponse(200, { claim: claim({ status: 'withdrawn', message: 'You withdrew this claim.', currentRound: null }) }),
    });
    renderApp('/claims/c1');
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw this claim' }));
    expect(screen.getByText(/cannot claim this item again/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, withdraw' }));
    expect(await screen.findByText('You withdrew this claim.')).toBeInTheDocument();
    expect(screen.queryByLabelText(QUESTIONS[0])).not.toBeInTheDocument();
  });

  it('lets the user back out of withdrawing', async () => {
    withClaim(claim());
    renderApp('/claims/c1');
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw this claim' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Withdraw this claim' })).toBeInTheDocument();
  });

  it('shows a checking state with a refresh while an evaluation is running', async () => {
    let calls = 0;
    routeFetch({
      ...base,
      'GET /api/claims/c1': () => {
        calls += 1;
        return jsonResponse(200, { claim: calls === 1 ? claim({ status: 'evaluating', message: 'Checking your answers…', currentRound: null, rounds: [{ kind: 'predefined', questions: QUESTIONS, answers: ['a', 'b'] }] }) : claim({ status: 'rejected', message: 'We could not verify that this item is yours.', currentRound: null }) });
      },
    });
    renderApp('/claims/c1');
    const banner = await screen.findByText(/Checking your answers…/);
    await userEvent.click(within(banner).getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('We could not verify that this item is yours.')).toBeInTheDocument();
  });

  it('says so when the claim does not exist, and offers retry for other errors', async () => {
    routeFetch({ ...base, 'GET /api/claims/c1': jsonResponse(404, { error: 'Claim not found' }) });
    const { unmount } = renderApp('/claims/c1');
    expect(await screen.findByRole('alert')).toHaveTextContent('This claim could not be found.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    unmount();
    routeFetch({ ...base, 'GET /api/claims/c1': jsonResponse(500, { error: 'Server error' }) });
    renderApp('/claims/c1');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('sends admins back to the home page', async () => {
    routeFetch({ ...base, 'GET /api/auth/me': jsonResponse(200, { user: { ...sampleUser, role: 'admin' } }), 'GET /api/claims/c1': jsonResponse(403, { error: 'Forbidden' }) });
    renderApp('/claims/c1');
    await waitFor(() => expect(screen.queryByText(/Ownership claim/)).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: /Hello/ })).toBeInTheDocument();
  });
});

describe('my claims page', () => {
  it('lists claims with their status and links to each', async () => {
    routeFetch({
      ...base,
      'GET /api/claims/mine': jsonResponse(200, {
        claims: [
          { id: 'c1', status: 'answering', message: '', report: card, createdAt: '2026-03-03T10:00:00.000Z' },
          { id: 'c2', status: 'inconclusive', message: '', report: { ...card, id: 'f2', description: 'Blue keys' }, createdAt: '2026-03-02T10:00:00.000Z' },
        ],
      }),
    });
    renderApp('/claims');
    expect(await screen.findByText('Waiting for your answers')).toBeInTheDocument();
    expect(screen.getByText('Under review')).toBeInTheDocument();
    const links = screen.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/claims/'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/claims/c1', '/claims/c2']);
  });

  it('has an empty state, and an error state with retry', async () => {
    routeFetch({ ...base, 'GET /api/claims/mine': jsonResponse(200, { claims: [] }) });
    const { unmount } = renderApp('/claims');
    expect(await screen.findByText('You have not claimed anything yet.')).toBeInTheDocument();
    unmount();
    let calls = 0;
    routeFetch({ ...base, 'GET /api/claims/mine': () => (++calls === 1 ? jsonResponse(500, { error: 'Server error' }) : jsonResponse(200, { claims: [] })) });
    renderApp('/claims');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('You have not claimed anything yet.')).toBeInTheDocument();
  });

  it('is linked from the home page', async () => {
    routeFetch({ ...base });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'My claims' })).toHaveAttribute('href', '/claims');
  });
});

describe('claims on a found report (the finder)', () => {
  const found = { ...sampleReport, id: 'r2', kind: 'found', category: 'keys', privateDetails: 'Blue keyring' };
  const detail = (claimsResponse) => routeFetch({ ...base, 'GET /api/reports/r2': jsonResponse(200, { report: found }), 'GET /api/reports/r2/claims': claimsResponse });

  it('shows the state of each claim and nothing about who made it', async () => {
    detail(jsonResponse(200, { claims: [{ id: 'c1', status: 'in_progress', createdAt: '2026-03-03T10:00:00.000Z' }, { id: 'c2', status: 'under_review', createdAt: '2026-03-04T10:00:00.000Z' }] }));
    renderApp('/reports/r2');
    const section = await screen.findByRole('region', { name: 'Claims on this item' });
    expect(await within(section).findByText(/In progress/)).toBeInTheDocument();
    expect(within(section).getByText(/Under review by an administrator/)).toBeInTheDocument();
    expect(within(section).getByText(/never shown who claimed it/)).toBeInTheDocument();
  });

  it('says so when nobody has claimed it', async () => {
    detail(jsonResponse(200, { claims: [] }));
    renderApp('/reports/r2');
    expect(await screen.findByText('No one has claimed this item yet.')).toBeInTheDocument();
  });

  it('is not shown on a lost report, which asks nothing', async () => {
    const fetchMock = routeFetch({ ...base, 'GET /api/reports/r1': jsonResponse(200, { report: sampleReport }) });
    renderApp('/reports/r1');
    await screen.findByRole('heading', { name: 'Phone' });
    expect(screen.queryByRole('region', { name: 'Claims on this item' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/claims'))).toBe(false);
  });
});
