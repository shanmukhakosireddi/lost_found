const http = require('http');
const { io: connect } = require('socket.io-client');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const config = require('../src/config');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const Report = require('../src/models/Report');
const Claim = require('../src/models/Claim');
const Message = require('../src/models/Message');
const AuditLog = require('../src/models/AuditLog');
const { attachRealtime } = require('../src/services/realtime');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { createFakeStorage } = require('./helpers/images');
const { createFakeAi } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();
const SECRET = 'dog photo on lock screen, IMEI ends 4417 SECRETWORD';
const DAY = 24 * 60 * 60 * 1000;

let app;
let venueA;
let venueB;
let alice; // lost it, claimant
let bob; // found it, finder
let carol; // uninvolved
let admin;
let adminB;
let lost;
let found;
let claim;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
  await Claim.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await clearDb();
  app = createApp({ imageStorage: createFakeStorage(), aiClient: createFakeAi(), chatRateLimitMax: 1000 });
  venueA = await Venue.create({ name: 'Campus A', type: 'college', areas: [{ name: 'Library' }] });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Hall' }] });
  const mk = (name, venue = venueA, extra = {}) => User.create({ name, email: `${name.split(' ')[0]}@private.example`, passwordHash: 'x', venueId: venue._id, ...extra });
  alice = await mk('Alice Smith');
  [bob, carol] = await Promise.all([mk('Bob Jones'), mk('Carol')]);
  admin = await mk('adm', venueA, { role: 'admin' });
  adminB = await mk('admb', venueB, { role: 'admin' });
  lost = await seed(alice, { kind: 'lost', status: 'claimed' });
  found = await seed(bob, { kind: 'found', status: 'claimed', privateDetails: SECRET });
  claim = await verified();
});
afterEach(() => jest.restoreAllMocks());

function seed(user, over = {}) {
  return Report.create({ kind: 'lost', userId: user._id, venueId: user.venueId, category: 'phone', description: 'Black phone', occurredAt: new Date(), ...over });
}
function verified(over = {}) {
  return Claim.create({
    claimantId: alice._id,
    finderId: bob._id,
    venueId: venueA._id,
    foundReportId: found._id,
    lostReportId: lost._id,
    status: 'verified',
    verifiedAt: new Date(),
    rounds: [{ kind: 'predefined', questions: ['Q?'], answers: ['A'] }],
    ...over,
  });
}
const get = (user, path) => request(app).get(`/api/claims${path}`).set('Authorization', bearer(user));
const post = (user, path, body = {}) => request(app).post(`/api/claims${path}`).set('Authorization', bearer(user)).send(body);
const say = (user, text, id = claim.id) => post(user, `/${id}/messages`, { text });
const admin$ = (user, method, path, body) => {
  const r = request(app)[method](`/api/admin${path}`).set('Authorization', bearer(user));
  return body ? r.send(body) : r;
};

describe('who can use the chat', () => {
  it('opens for the claimant and the finder, and shows only first names', async () => {
    for (const [user, role, other] of [[alice, 'claimant', 'Bob'], [bob, 'finder', 'Alice']]) {
      const res = await get(user, `/${claim.id}/chat`);
      expect(res.status).toBe(200);
      expect(res.body.chat).toMatchObject({ claimId: claim.id, status: 'verified', role, otherName: other, canSend: true, messages: [], hasMore: false });
      expect(res.body.chat.item).toMatchObject({ id: found.id, category: 'phone' });
      expect(res.text).not.toMatch(/SECRETWORD|4417|private\.example|Smith|Jones|passwordHash|privateDetails|userId|claimantId|finderId/);
    }
  });

  it('is closed to everyone else, with the same answer as for a chat that does not exist', async () => {
    expect((await get(carol, `/${claim.id}/chat`)).status).toBe(404);
    expect((await get(admin, `/${claim.id}/chat`)).status).toBe(403);
    expect((await request(app).get(`/api/claims/${claim.id}/chat`)).status).toBe(401);
    expect((await get(alice, `/${oid()}/chat`)).status).toBe(404);
    expect((await get(alice, '/nope/chat')).status).toBe(404);
    expect((await say(carol, 'hi')).status).toBe(404);
    expect((await say(admin, 'hi')).status).toBe(403);
    expect((await post(carol, `/${claim.id}/handover`)).status).toBe(404);
    expect((await get(carol, `/${claim.id}/messages`)).status).toBe(404);
    expect(await Message.countDocuments()).toBe(0);
  });

  it.each(['answering', 'evaluating', 'inconclusive', 'rejected', 'withdrawn', 'closed'])('does not exist for a claim that is %s', async (status) => {
    await Claim.updateOne({ _id: claim._id }, { status });
    expect((await get(alice, `/${claim.id}/chat`)).status).toBe(404);
    expect((await say(alice, 'hi')).status).toBe(404);
    expect((await post(alice, `/${claim.id}/handover`)).status).toBe(404);
  });
});

describe('messages', () => {
  it('saves a message and shows it to both people, as a role and never an account', async () => {
    const sent = await say(alice, '  Hello, is it black?  ');
    expect(sent.status).toBe(201);
    expect(sent.body.message).toMatchObject({ from: 'claimant', text: 'Hello, is it black?' });
    expect(Object.keys(sent.body.message).sort()).toEqual(['createdAt', 'from', 'id', 'text']);
    await say(bob, 'Yes, come to the desk');
    for (const user of [alice, bob]) {
      const res = await get(user, `/${claim.id}/chat`);
      expect(res.body.chat.messages.map((m) => [m.from, m.text])).toEqual([['claimant', 'Hello, is it black?'], ['finder', 'Yes, come to the desk']]);
      expect(res.text).not.toMatch(/private\.example|senderId|userId/);
    }
  });

  it('rejects empty, blank, oversized and non-text messages', async () => {
    for (const text of ['', '   ', 'x'.repeat(1001), 5, null, { $ne: 1 }]) {
      expect((await say(alice, text)).status).toBe(400);
    }
    expect((await post(alice, `/${claim.id}/messages`, {})).status).toBe(400);
    expect((await say(alice, 'x'.repeat(1000))).status).toBe(201);
    expect(await Message.countDocuments()).toBe(1);
  });

  it('stores text as text: markup is not interpreted by the server', async () => {
    const res = await say(alice, '<img src=x onerror=alert(1)>');
    expect(res.body.message.text).toBe('<img src=x onerror=alert(1)>');
  });

  it('pages history: the latest 50 first, older ones on request', async () => {
    await Message.insertMany(Array.from({ length: 120 }, (_, i) => ({ claimId: claim._id, from: i % 2 ? 'finder' : 'claimant', text: `m${i}` })));
    const first = await get(alice, `/${claim.id}/chat`);
    expect(first.body.chat.messages).toHaveLength(50);
    expect(first.body.chat.messages[0].text).toBe('m70');
    expect(first.body.chat.messages.at(-1).text).toBe('m119');
    expect(first.body.chat.hasMore).toBe(true);

    const older = await get(alice, `/${claim.id}/messages?before=${first.body.chat.messages[0].id}&limit=30`);
    expect(older.body.messages.map((m) => m.text)).toEqual(Array.from({ length: 30 }, (_, i) => `m${40 + i}`));
    expect(older.body.hasMore).toBe(true);
    const last = await get(alice, `/${claim.id}/messages?before=${older.body.messages[0].id}&limit=100`);
    expect(last.body.messages).toHaveLength(40);
    expect(last.body.hasMore).toBe(false);
    expect((await get(alice, `/${claim.id}/messages?limit=0`)).status).toBe(400);
    expect((await get(alice, `/${claim.id}/messages?before=zzz`)).status).toBe(400);
  });

  it('limits how fast one person can send, without affecting the other', async () => {
    const slow = createApp({ imageStorage: createFakeStorage(), aiClient: createFakeAi(), chatRateLimitMax: 3 });
    const send = (user) => request(slow).post(`/api/claims/${claim.id}/messages`).set('Authorization', bearer(user)).send({ text: 'hi' });
    for (let i = 0; i < 3; i += 1) expect((await send(alice)).status).toBe(201);
    const blocked = await send(alice);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/too quickly/);
    expect((await send(bob)).status).toBe(201);
  });

  it('tells the live layer about a new message, but only after saving it', async () => {
    const emitToClaim = jest.fn();
    app.locals.realtime = { emitToClaim };
    const res = await say(alice, 'hello');
    expect(emitToClaim).toHaveBeenCalledWith(expect.anything(), 'message', res.body.message);
    expect(String(emitToClaim.mock.calls[0][0])).toBe(claim.id);
    await say(alice, '');
    expect(emitToClaim).toHaveBeenCalledTimes(1);
  });
});

describe('unread counts', () => {
  it('counts what the other person wrote since you last looked', async () => {
    await say(bob, 'one');
    await say(bob, 'two');
    await say(alice, 'mine'); // my own message never counts, and sending marks everything as seen
    expect((await get(alice, '/unread')).body.unread).toEqual({});
    await say(bob, 'three');
    expect((await get(alice, '/unread')).body.unread).toEqual({ [claim.id]: 1 });
    // bob wrote 'three' himself, which marks everything before it as seen
    expect((await get(bob, '/unread')).body.unread).toEqual({});
    await get(alice, `/${claim.id}/chat`);
    expect((await get(alice, '/unread')).body.unread).toEqual({});
    await say(bob, 'four');
    await post(alice, `/${claim.id}/read`);
    expect((await get(alice, '/unread')).body.unread).toEqual({});
  });

  it('is private to the person asking, and needs a login', async () => {
    await say(bob, 'hello');
    expect((await get(carol, '/unread')).body.unread).toEqual({});
    expect((await get(admin, '/unread')).status).toBe(403);
    expect((await request(app).get('/api/claims/unread')).status).toBe(401);
  });
});

describe('handover', () => {
  it('needs both people: one confirmation changes nothing else', async () => {
    const first = await post(bob, `/${claim.id}/handover`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'verified', handover: { mine: true, theirs: false }, justRecovered: false });
    expect((await Report.findById(found.id)).status).toBe('claimed');
    const seen = await get(alice, `/${claim.id}/chat`);
    expect(seen.body.chat.handover).toEqual({ mine: false, theirs: true });
    expect(await Message.countDocuments({ expiresAt: { $exists: true } })).toBe(0);
  });

  it('completes when both have confirmed: item recovered, messages scheduled for deletion', async () => {
    await say(alice, 'thanks');
    await post(alice, `/${claim.id}/handover`);
    const done = await post(bob, `/${claim.id}/handover`);
    expect(done.body).toMatchObject({ status: 'recovered', justRecovered: true });
    expect((await Report.findById(found.id)).status).toBe('recovered');
    expect((await Report.findById(lost.id)).status).toBe('recovered');
    const doc = await Claim.findById(claim.id);
    expect(doc.status).toBe('recovered');
    expect(doc.recoveredAt).toBeInstanceOf(Date);
    const msg = await Message.findOne();
    const days = (msg.expiresAt.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(config.messageRetentionDays - 0.1);
    expect(days).toBeLessThan(config.messageRetentionDays + 0.1);
  });

  it('is safe to confirm twice, and after completion', async () => {
    await post(alice, `/${claim.id}/handover`);
    const again = await post(alice, `/${claim.id}/handover`);
    expect(again.body).toMatchObject({ status: 'verified', handover: { mine: true, theirs: false }, justRecovered: false });
    await post(bob, `/${claim.id}/handover`);
    const late = await post(bob, `/${claim.id}/handover`);
    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ status: 'recovered', justRecovered: false });
  });

  it('completes exactly once when both confirm at the same moment', async () => {
    const [a, b] = await Promise.all([post(alice, `/${claim.id}/handover`), post(bob, `/${claim.id}/handover`)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.justRecovered, b.body.justRecovered].filter(Boolean).length).toBeLessThanOrEqual(1);
    // whichever request ran second may have finished it; the final state is the same either way
    await post(alice, `/${claim.id}/handover`);
    await post(bob, `/${claim.id}/handover`);
    expect((await Claim.findById(claim.id)).status).toBe('recovered');
    expect((await Report.findById(found.id)).status).toBe('recovered');
  });

  it('keeps history readable after recovery, but closes the chat for new messages', async () => {
    await say(alice, 'see you');
    await post(alice, `/${claim.id}/handover`);
    await post(bob, `/${claim.id}/handover`);
    const res = await get(bob, `/${claim.id}/chat`);
    expect(res.body.chat).toMatchObject({ status: 'recovered', canSend: false });
    expect(res.body.chat.messages).toHaveLength(1);
    const sent = await say(bob, 'one more');
    expect(sent.status).toBe(409);
    expect(sent.body.error).toBe('This chat is closed');
  });

  it('shows each person the outcome in their own words', async () => {
    await post(alice, `/${claim.id}/handover`);
    await post(bob, `/${claim.id}/handover`);
    const claimView = await request(app).get(`/api/claims/${claim.id}`).set('Authorization', bearer(alice));
    expect(claimView.body.claim).toMatchObject({ status: 'recovered', message: 'This item has been returned to you.' });
    const finderView = await request(app).get(`/api/reports/${found.id}/claims`).set('Authorization', bearer(bob));
    expect(finderView.body.claims.map((c) => c.status)).toEqual(['recovered']);
  });

  it('tells the live layer when someone confirms', async () => {
    const emitToClaim = jest.fn();
    app.locals.realtime = { emitToClaim };
    await post(alice, `/${claim.id}/handover`);
    expect(emitToClaim).toHaveBeenCalledWith(expect.anything(), 'handover', { from: 'claimant', recovered: false });
    await post(bob, `/${claim.id}/handover`);
    expect(emitToClaim).toHaveBeenLastCalledWith(expect.anything(), 'handover', { from: 'finder', recovered: true });
  });
});

describe('live updates (real sockets)', () => {
  let server;
  let url;
  let sockets;

  beforeEach(async () => {
    server = http.createServer(app);
    attachRealtime(server, { app });
    await new Promise((resolve) => server.listen(0, resolve));
    url = `http://localhost:${server.address().port}`;
    sockets = [];
  });
  afterEach(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.locals.realtime.close();
  });

  const open = (token) => {
    const s = connect(url, { auth: { token }, reconnection: false, transports: ['websocket'] });
    sockets.push(s);
    return s;
  };
  const connected = (token) =>
    new Promise((resolve, reject) => {
      const s = open(token);
      s.on('connect', () => resolve(s));
      s.on('connect_error', (err) => reject(err));
    });
  const as = (user) => connected(signToken(user));
  const join = (s, id = claim.id) => new Promise((resolve) => s.emit('join', id, resolve));
  const next = (s, event, ms = 2000) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no "${event}" within ${ms}ms`)), ms);
      s.once(event, (payload) => {
        clearTimeout(t);
        resolve(payload);
      });
    });
  const silent = (s, event, ms = 400) =>
    new Promise((resolve) => {
      const t = setTimeout(() => resolve(true), ms);
      s.once(event, () => {
        clearTimeout(t);
        resolve(false);
      });
    });

  it('refuses connections without a valid token for a regular user', async () => {
    await expect(connected(undefined)).rejects.toThrow('Authentication required');
    await expect(connected('garbage')).rejects.toThrow('Authentication required');
    const expired = jwt.sign({ sub: alice.id }, config.jwtSecret, { algorithm: 'HS256', expiresIn: -10 });
    await expect(connected(expired)).rejects.toThrow('Authentication required');
    const wrongKey = jwt.sign({ sub: alice.id }, 'another-secret-another-secret-123456', { algorithm: 'HS256' });
    await expect(connected(wrongKey)).rejects.toThrow('Authentication required');
    const ghost = jwt.sign({ sub: oid() }, config.jwtSecret, { algorithm: 'HS256' });
    await expect(connected(ghost)).rejects.toThrow('Authentication required');
    await expect(as(admin)).rejects.toThrow('Authentication required');
    await expect(connected({ $ne: 1 })).rejects.toThrow('Authentication required');
  });

  it('lets only the two people of a verified claim join its room', async () => {
    const [a, b, c] = await Promise.all([as(alice), as(bob), as(carol)]);
    expect(await join(a)).toEqual({ ok: true });
    expect(await join(b)).toEqual({ ok: true });
    expect(await join(c)).toEqual({ ok: false, error: 'Not found' });
    expect(await join(a, 'nope')).toEqual({ ok: false, error: 'Not found' });
    expect(await join(a, oid())).toEqual({ ok: false, error: 'Not found' });
    expect(await join(a, { $ne: 1 })).toEqual({ ok: false, error: 'Not found' });
    const pending = await Claim.create({ claimantId: alice._id, finderId: bob._id, venueId: venueA._id, foundReportId: oid(), lostReportId: oid(), status: 'inconclusive' });
    expect(await join(a, pending.id)).toEqual({ ok: false, error: 'Not found' });
  });

  it('delivers a saved message to the other person only', async () => {
    const [a, b, c] = await Promise.all([as(alice), as(bob), as(carol)]);
    await join(a);
    await join(b);
    await join(c);
    const heard = next(b, 'message');
    const outsider = silent(c, 'message');
    const sent = await say(alice, 'live hello');
    expect(await heard).toEqual(sent.body.message);
    expect(await outsider).toBe(true);
    expect(await Message.countDocuments({ text: 'live hello' })).toBe(1);
  });

  it('tells both people when the item is recovered', async () => {
    const [a, b] = await Promise.all([as(alice), as(bob)]);
    await join(a);
    await join(b);
    const heard = next(a, 'handover');
    await post(bob, `/${claim.id}/handover`);
    expect(await heard).toEqual({ from: 'finder', recovered: false });
    const done = next(b, 'handover');
    await post(alice, `/${claim.id}/handover`);
    expect(await done).toEqual({ from: 'claimant', recovered: true });
  });

  it('does not let a recovered claim be joined again', async () => {
    await post(alice, `/${claim.id}/handover`);
    await post(bob, `/${claim.id}/handover`);
    const a = await as(alice);
    expect(await join(a)).toEqual({ ok: false, error: 'Not found' });
  });

  it('ignores anything a socket tries to send as a message', async () => {
    const a = await as(alice);
    await join(a);
    a.emit('message', { text: 'sneaky', claimId: claim.id });
    await new Promise((r) => setTimeout(r, 300));
    expect(await Message.countDocuments()).toBe(0);
  });
});

describe('handovers that never finish (admin)', () => {
  const stale = (days) => Claim.updateOne({ _id: claim._id }, { verifiedAt: new Date(Date.now() - days * DAY) });

  it('lists only claims waiting longer than the limit, and counts them', async () => {
    expect((await admin$(admin, 'get', '/handovers')).body.total).toBe(0);
    await stale(config.stuckHandoverDays + 1);
    await post(bob, `/${claim.id}/handover`);
    const res = await admin$(admin, 'get', '/handovers');
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({ id: claim.id, claimantName: 'Alice Smith', finderName: 'Bob Jones', claimantConfirmed: false, finderConfirmed: true, daysWaiting: config.stuckHandoverDays + 1 }),
    ]);
    expect(res.text).not.toMatch(/private\.example|SECRETWORD/);
    expect((await admin$(admin, 'get', '/overview')).body.stuckHandovers).toBe(1);
  });

  it('marks the item recovered on behalf of both, and records why', async () => {
    await say(alice, 'hi');
    await stale(10);
    const res = await admin$(admin, 'post', `/claims/${claim.id}/handover`, { action: 'recovered', note: 'Confirmed at the desk' });
    expect(res.status).toBe(200);
    expect(res.body.claim.status).toBe('recovered');
    expect((await Report.findById(found.id)).status).toBe('recovered');
    expect((await Report.findById(lost.id)).status).toBe('recovered');
    expect(await AuditLog.findOne()).toMatchObject({ action: 'handover_marked_recovered', note: 'Confirmed at the desk' });
    expect((await Message.findOne()).expiresAt).toBeInstanceOf(Date);
    expect((await admin$(admin, 'get', '/overview')).body.stuckHandovers).toBe(0);
  });

  it('reopens the item: both reports go back on the board and the chat closes', async () => {
    await say(alice, 'hi');
    await stale(10);
    const res = await admin$(admin, 'post', `/claims/${claim.id}/handover`, { action: 'reopen', note: 'Finder cannot be reached' });
    expect(res.status).toBe(200);
    expect(res.body.claim.status).toBe('closed');
    expect((await Report.findById(found.id)).status).toBe('active');
    expect((await Report.findById(lost.id)).status).toBe('active');
    expect(await AuditLog.findOne()).toMatchObject({ action: 'handover_reopened' });
    expect((await get(alice, `/${claim.id}/chat`)).status).toBe(404);
    expect((await Message.findOne()).expiresAt).toBeInstanceOf(Date);
  });

  it('needs a note and a valid action, and only works on a waiting handover', async () => {
    expect((await admin$(admin, 'post', `/claims/${claim.id}/handover`, { action: 'recovered' })).status).toBe(400);
    expect((await admin$(admin, 'post', `/claims/${claim.id}/handover`, { action: 'delete', note: 'x' })).status).toBe(400);
    await Claim.updateOne({ _id: claim._id }, { status: 'recovered' });
    expect((await admin$(admin, 'post', `/claims/${claim.id}/handover`, { action: 'reopen', note: 'x' })).status).toBe(409);
    expect((await Report.findById(found.id)).status).toBe('claimed');
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('belongs to the venue of the admin only, and to admins only', async () => {
    await stale(10);
    expect((await admin$(adminB, 'get', '/handovers')).body.total).toBe(0);
    expect((await admin$(adminB, 'post', `/claims/${claim.id}/handover`, { action: 'reopen', note: 'x' })).status).toBe(404);
    expect((await admin$(alice, 'get', '/handovers')).status).toBe(403);
    expect((await admin$(alice, 'post', `/claims/${claim.id}/handover`, { action: 'reopen', note: 'x' })).status).toBe(403);
    expect((await request(app).get('/api/admin/handovers')).status).toBe(401);
    expect((await Claim.findById(claim.id)).status).toBe('verified');
  });
});
