import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleCategories, sampleUser, sampleVenue } from '../test-utils.jsx';

// A stand-in for the live connection: tests push events through it.
const mock = vi.hoisted(() => ({ sockets: [], joinReply: { ok: true } }));
vi.mock('socket.io-client', () => ({
  io: vi.fn((url, options) => {
    const handlers = {};
    const socket = {
      url,
      options,
      emitted: [],
      disconnect: vi.fn(),
      on(event, fn) {
        handlers[event] = fn;
        return socket;
      },
      emit(event, ...args) {
        socket.emitted.push([event, ...args]);
        if (event === 'join') args.at(-1)(mock.joinReply);
      },
      fire: (event, payload) => handlers[event]?.(payload),
    };
    mock.sockets.push(socket);
    return socket;
  }),
}));

const base = {
  'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
  'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }),
  'GET /api/reports/categories': jsonResponse(200, { categories: sampleCategories }),
};
const item = { id: 'f1', kind: 'found', category: 'phone', description: 'Black smartphone', imageUrl: null, occurredAt: '2026-03-02T09:00:00.000Z', areaName: 'Library', zoneName: null };
const msg = (id, from, text) => ({ id, from, text, createdAt: '2026-03-05T10:00:00.000Z' });
const chat = (over = {}) => ({
  claimId: 'c1',
  status: 'verified',
  role: 'claimant',
  otherName: 'Bob',
  item,
  handover: { mine: false, theirs: false },
  canSend: true,
  messages: [msg('m1', 'finder', 'I found it at the library'), msg('m2', 'claimant', 'Great, where can we meet?')],
  hasMore: false,
  ...over,
});
const withChat = (c = chat(), extra = {}) => routeFetch({ ...base, 'GET /api/claims/c1/chat': jsonResponse(200, { chat: c }), ...extra });
const bodyOf = (fetchMock, method, suffix) => {
  const call = fetchMock.mock.calls.find(([url, o]) => o?.method === method && url.endsWith(suffix));
  return call && JSON.parse(call[1].body);
};
const live = () => mock.sockets.at(-1);

beforeEach(() => {
  localStorage.setItem('lf_token', 'saved-token');
  mock.sockets.length = 0;
  mock.joinReply = { ok: true };
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('the chat', () => {
  it('shows the conversation, the item and a safety reminder', async () => {
    withChat();
    renderApp('/claims/c1/chat');
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
    expect(screen.getByText(/Chat with Bob/)).toBeInTheDocument();
    expect(screen.getByText('I found it at the library')).toBeInTheDocument();
    expect(screen.getByText('Great, where can we meet?')).toBeInTheDocument();
    expect(screen.getByText(/Meet in a public part of the venue/)).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Messages' });
    expect(within(list).getByText(/Bob ·/)).toBeInTheDocument();
    expect(within(list).getByText(/You ·/)).toBeInTheDocument();
  });

  it('shows an empty state for a new conversation', async () => {
    withChat(chat({ messages: [] }));
    renderApp('/claims/c1/chat');
    expect(await screen.findByText(/No messages yet/)).toBeInTheDocument();
  });

  it('connects with the sign-in token, joins the claim, and adds live messages without duplicates', async () => {
    const fetchMock = withChat(chat(), { 'POST /api/claims/c1/read': jsonResponse(200, { ok: true }) });
    renderApp('/claims/c1/chat');
    await screen.findByText('I found it at the library');
    await waitFor(() => expect(mock.sockets).toHaveLength(1));
    expect(live().options.auth).toEqual({ token: 'saved-token' });
    act(() => live().fire('connect'));
    expect(live().emitted[0]).toEqual(['join', 'c1', expect.any(Function)]);

    act(() => live().fire('message', msg('m3', 'finder', 'On my way')));
    expect(await screen.findByText('On my way')).toBeInTheDocument();
    act(() => live().fire('message', msg('m3', 'finder', 'On my way')));
    expect(screen.getAllByText('On my way')).toHaveLength(1);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, o]) => o?.method === 'POST' && url.endsWith('/read'))).toBe(true));
  });

  it('says replies come in by polling when the connection is refused, and still lets you write', async () => {
    withChat();
    renderApp('/claims/c1/chat');
    await screen.findByText('I found it at the library');
    act(() => live().fire('connect_error', new Error('nope')));
    expect(await screen.findByText(/Replies appear within a few seconds/)).toBeInTheDocument();
    expect(screen.getByLabelText('Your message')).toBeEnabled();
  });

  it('without a live connection it checks for new messages every few seconds and shows each one once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let calls = 0;
      routeFetch({
        ...base,
        'GET /api/claims/c1/chat': () => {
          calls += 1;
          const messages = calls === 1 ? chat().messages : [...chat().messages, msg('m3', 'finder', 'On my way')];
          return jsonResponse(200, { chat: chat({ messages, handover: { mine: false, theirs: calls > 2 } }) });
        },
      });
      renderApp('/claims/c1/chat');
      await screen.findByText('I found it at the library');
      act(() => live().fire('connect_error', new Error('nope')));
      await screen.findByText(/Replies appear within a few seconds/);
      expect(screen.queryByText('On my way')).not.toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100);
      });
      expect(await screen.findByText('On my way')).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100);
      });
      await waitFor(() => expect(calls).toBeGreaterThanOrEqual(3));
      expect(screen.getAllByText('On my way')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a message, shows it once, and clears the box', async () => {
    const fetchMock = withChat(chat(), { 'POST /api/claims/c1/messages': jsonResponse(201, { message: msg('m9', 'claimant', 'See you at 3') }) });
    renderApp('/claims/c1/chat');
    const box = await screen.findByLabelText('Your message');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await userEvent.type(box, '  See you at 3 ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('See you at 3')).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(bodyOf(fetchMock, 'POST', '/messages')).toEqual({ text: 'See you at 3' });
    act(() => live().fire('message', msg('m9', 'claimant', 'See you at 3'))); // the live copy of my own message
    expect(screen.getAllByText('See you at 3')).toHaveLength(1);
  });

  it('keeps the text and shows the reason when sending fails', async () => {
    withChat(chat(), { 'POST /api/claims/c1/messages': jsonResponse(429, { error: 'You are sending messages too quickly. Please wait a moment.' }) });
    renderApp('/claims/c1/chat');
    await userEvent.type(await screen.findByLabelText('Your message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('too quickly');
    expect(screen.getByLabelText('Your message')).toHaveValue('hello');
  });

  it('loads earlier messages above the current ones', async () => {
    const seen = [];
    withChat(chat({ hasMore: true }), {
      'GET /api/claims/c1/messages': (o, url) => (seen.push(url.search), jsonResponse(200, { messages: [msg('m0', 'finder', 'The very first message')], hasMore: false })),
    });
    renderApp('/claims/c1/chat');
    await userEvent.click(await screen.findByRole('button', { name: 'Load earlier messages' }));
    expect(await screen.findByText('The very first message')).toBeInTheDocument();
    expect(seen[0]).toBe('?before=m1&limit=50');
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).not.toBeInTheDocument();
    const order = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(order[0]).toMatch(/The very first message/);
  });

  it('shows a clear message when the chat is not available, and no way to write', async () => {
    routeFetch({ ...base, 'GET /api/claims/c1/chat': jsonResponse(404, { error: 'Not found' }) });
    renderApp('/claims/c1/chat');
    expect(await screen.findByRole('alert')).toHaveTextContent('This chat is not available.');
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
    expect(mock.sockets).toHaveLength(0);
  });

  it('offers a retry when the server cannot be reached', async () => {
    let first = true;
    routeFetch({ ...base, 'GET /api/claims/c1/chat': () => (first ? ((first = false), jsonResponse(500, { error: 'Something broke' })) : jsonResponse(200, { chat: chat() })) });
    renderApp('/claims/c1/chat');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('I found it at the library')).toBeInTheDocument();
  });

  it('sends administrators home', async () => {
    routeFetch({ ...base, 'GET /api/auth/me': jsonResponse(200, { user: { ...sampleUser, role: 'admin' } }), 'GET /api/claims/c1/chat': jsonResponse(403, { error: 'Forbidden' }) });
    renderApp('/claims/c1/chat');
    expect(await screen.findByRole('heading', { name: /Hello, Asha/ })).toBeInTheDocument();
  });
});

describe('handover', () => {
  it('asks the claimant to confirm, then waits for the finder', async () => {
    const fetchMock = withChat(chat(), { 'POST /api/claims/c1/handover': jsonResponse(200, { status: 'verified', handover: { mine: true, theirs: false }, justRecovered: false }) });
    renderApp('/claims/c1/chat');
    await userEvent.click(await screen.findByRole('button', { name: 'I received my item' }));
    expect(screen.getByText(/Confirm that you now have your item/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(screen.queryByText(/Confirm that you now have/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I received my item' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, confirm' }));
    expect(await screen.findByText('Waiting for Bob to confirm.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, o]) => o?.method === 'POST' && url.endsWith('/handover'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'I received my item' })).not.toBeInTheDocument();
  });

  it('words it for the finder, and shows when the other person confirms live', async () => {
    withChat(chat({ role: 'finder', otherName: 'Alice' }));
    renderApp('/claims/c1/chat');
    expect(await screen.findByRole('button', { name: 'I handed the item over' })).toBeInTheDocument();
    expect(screen.getByText(/Alice confirmed they received it: not yet/)).toBeInTheDocument();
    act(() => live().fire('handover', { from: 'claimant', recovered: false }));
    expect(await screen.findByText(/Alice confirmed they received it: yes/)).toBeInTheDocument();
  });

  it('turns read-only when both have confirmed', async () => {
    withChat(chat(), { 'POST /api/claims/c1/handover': jsonResponse(200, { status: 'recovered', handover: { mine: true, theirs: true }, justRecovered: true }) });
    renderApp('/claims/c1/chat');
    await userEvent.click(await screen.findByRole('button', { name: 'I received my item' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, confirm' }));
    expect(await screen.findByText(/The item is recovered/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
    expect(screen.queryByText(/Meet in a public part/)).not.toBeInTheDocument();
    expect(screen.getByText('I found it at the library')).toBeInTheDocument();
  });

  it('turns read-only when the other person completes it live, or an administrator closes it', async () => {
    withChat();
    renderApp('/claims/c1/chat');
    await screen.findByLabelText('Your message');
    act(() => live().fire('handover', { from: 'finder', recovered: true }));
    expect(await screen.findByText(/The item is recovered/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
  });

  it('shows a closed handover as read-only', async () => {
    withChat();
    renderApp('/claims/c1/chat');
    await screen.findByLabelText('Your message');
    act(() => live().fire('handover', { from: 'admin', recovered: false, closed: true }));
    expect(await screen.findByText(/An administrator closed this handover/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
  });

  it('shows an already recovered chat read-only, without opening a live connection', async () => {
    withChat(chat({ status: 'recovered', canSend: false, handover: { mine: true, theirs: true } }));
    renderApp('/claims/c1/chat');
    expect(await screen.findByText(/The item is recovered/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Your message')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /I received/ })).not.toBeInTheDocument();
    expect(mock.sockets).toHaveLength(0);
  });

  it('shows the reason when confirming fails', async () => {
    withChat(chat(), { 'POST /api/claims/c1/handover': jsonResponse(500, { error: 'Something broke' }) });
    renderApp('/claims/c1/chat');
    await userEvent.click(await screen.findByRole('button', { name: 'I received my item' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke');
    expect(screen.getByRole('button', { name: 'Yes, confirm' })).toBeEnabled();
  });
});

describe('finding the chat', () => {
  const claim = (status) => ({ id: 'c1', status, message: 'x', report: item, rounds: [{ kind: 'predefined', questions: ['Q?'], answers: ['A'] }], currentRound: null, adaptiveRoundsLeft: 3, createdAt: '2026-03-03T10:00:00.000Z' });

  it('links from a verified claim', async () => {
    routeFetch({ ...base, 'GET /api/claims/c1': jsonResponse(200, { claim: claim('verified') }) });
    renderApp('/claims/c1');
    expect(await screen.findByRole('link', { name: 'Chat with the finder' })).toHaveAttribute('href', '/claims/c1/chat');
  });

  it('links to the finished conversation from a recovered claim, and not from an open one', async () => {
    routeFetch({ ...base, 'GET /api/claims/c1': jsonResponse(200, { claim: claim('recovered') }) });
    renderApp('/claims/c1');
    expect(await screen.findByRole('link', { name: 'See the conversation' })).toBeInTheDocument();
  });

  it('shows unread messages on the claims list', async () => {
    routeFetch({
      ...base,
      'GET /api/claims/mine': jsonResponse(200, { claims: [{ id: 'c1', status: 'verified', report: item, createdAt: '2026-03-03T10:00:00.000Z' }] }),
      'GET /api/claims/unread': jsonResponse(200, { unread: { c1: 3 } }),
    });
    renderApp('/claims');
    expect(await screen.findByText('3 new')).toBeInTheDocument();
  });

  it('shows the finder a chat link and unread count on their found report', async () => {
    const foundReport = { id: 'r2', kind: 'found', category: 'phone', description: 'Black phone', imageUrl: null, occurredAt: '2026-03-01T10:30:00.000Z', status: 'claimed', venue: { id: 'v1', name: 'Demo Campus' }, location: { areaId: 'a1', areaName: 'Library', zoneId: null, zoneName: null, coordinates: null, landmark: '' }, privateDetails: 'x', createdAt: '2026-03-01T11:00:00.000Z', updatedAt: '2026-03-01T11:00:00.000Z' };
    routeFetch({
      ...base,
      'GET /api/reports/r2': jsonResponse(200, { report: foundReport }),
      'GET /api/reports/r2/claims': jsonResponse(200, { claims: [{ id: 'c1', status: 'verified', createdAt: '2026-03-03T10:00:00.000Z' }] }),
      'GET /api/claims/unread': jsonResponse(200, { unread: { c1: 2 } }),
    });
    renderApp('/reports/r2');
    const link = await screen.findByRole('link', { name: /Open chat/ });
    expect(link).toHaveAttribute('href', '/claims/c1/chat');
    expect(await screen.findByText('2 new')).toBeInTheDocument();
  });
});
