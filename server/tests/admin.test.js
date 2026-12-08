const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const Report = require('../src/models/Report');
const Claim = require('../src/models/Claim');
const Flag = require('../src/models/Flag');
const AuditLog = require('../src/models/AuditLog');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { createFakeStorage } = require('./helpers/images');
const { createFakeAi, verdict } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();
const SECRET = 'dog photo on lock screen, IMEI ends 4417 SECRETWORD';

let ai;
let app;
let venueA;
let venueB;
let alice; // lost the phone
let bob; // found the phone
let carol;
let admin; // venue A
let admin2; // venue A, second admin
let adminB; // venue B
let outsider; // user in venue B
let lost;
let found;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
  await Claim.init();
  await Flag.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await clearDb();
  ai = createFakeAi();
  app = createApp({ imageStorage: createFakeStorage(), aiClient: ai });
  venueA = await Venue.create({ name: 'Campus A', type: 'college', areas: [{ name: 'Library' }] });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Hall' }] });
  const mk = (name, venue = venueA, extra = {}) => User.create({ name, email: `${name}@private.example`, passwordHash: 'x', venueId: venue._id, ...extra });
  [alice, bob, carol] = await Promise.all([mk('alice'), mk('bob'), mk('carol')]);
  admin = await mk('adm', venueA, { role: 'admin' });
  admin2 = await mk('adm2', venueA, { role: 'admin' });
  adminB = await mk('admb', venueB, { role: 'admin' });
  outsider = await mk('out', venueB);
  lost = await seed(alice, { kind: 'lost' });
  found = await seed(bob, { kind: 'found', privateDetails: SECRET });
});
afterEach(() => jest.restoreAllMocks());

function seed(user, over = {}) {
  return Report.create({ kind: 'lost', userId: user._id, venueId: user.venueId, category: 'phone', description: 'Black phone', occurredAt: new Date(), ...over });
}

// A claim that the AI left inconclusive, with its stored findings.
async function inconclusive(over = {}) {
  return Claim.create({
    claimantId: alice._id,
    finderId: bob._id,
    venueId: venueA._id,
    foundReportId: found._id,
    lostReportId: lost._id,
    status: 'inconclusive',
    rounds: [{ kind: 'predefined', questions: ['Q1?', 'Q2?'], answers: ['red case', 'a crack'] }],
    evaluations: [
      {
        at: new Date(),
        outcome: 'inconclusive',
        reason: 'exhausted',
        model: 'm',
        facts: [
          { id: 'f1', text: 'dog photo on lock screen', status: 'supported', quote: 'a dog' },
          { id: 'f2', text: 'IMEI ends 4417', status: 'not_addressed' },
        ],
      },
    ],
    ...over,
  });
}

const as = (user, method, path, body) => {
  const req = request(app)[method](`/api/admin${path}`);
  if (user) req.set('Authorization', bearer(user));
  return body ? req.send(body) : req;
};

describe('access control', () => {
  const claimId = oid();
  const rows = [
    ['get', '/overview'],
    ['get', '/claims'],
    ['get', `/claims/${claimId}`],
    ['post', `/claims/${claimId}/decision`, { outcome: 'rejected', note: 'x' }],
    ['post', `/claims/${claimId}/info-request`, { questions: ['Why?'] }],
    ['get', '/reports'],
    ['get', `/reports/${claimId}`],
    ['post', `/reports/${claimId}/takedown`, { reason: 'x' }],
    ['get', '/flags'],
    ['post', `/flags/${claimId}/resolve`, { outcome: 'dismissed' }],
    ['get', '/restrictions'],
    ['post', `/users/${claimId}/restriction`, { reason: 'x' }],
    ['delete', `/users/${claimId}/restriction`],
    ['get', '/audit'],
  ];
  // every row needs three values, or jest hands the last parameter a `done` callback
  const routes = rows.map(([method, path, body = null]) => [method, path, body]);

  it.each(routes)('%s %s needs a login', async (method, path, body) => {
    expect((await as(null, method, path, body)).status).toBe(401);
  });

  it.each(routes)('%s %s is closed to regular users', async (method, path, body) => {
    expect((await as(alice, method, path, body)).status).toBe(403);
  });

  it('refuses an admin who somehow has no venue', async () => {
    const stray = await User.collection.insertOne({ name: 's', email: 's@x.com', passwordHash: 'x', role: 'admin', venueId: null });
    const token = signToken({ _id: stray.insertedId, id: stray.insertedId.toString(), role: 'admin' });
    const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('answers 404 for malformed ids', async () => {
    expect((await as(admin, 'get', '/claims/nope')).status).toBe(404);
    expect((await as(admin, 'get', '/reports/nope')).status).toBe(404);
    expect((await as(admin, 'delete', '/users/nope/restriction')).status).toBe(404);
  });
});

describe('another venue looks empty and nonexistent', () => {
  it('hides claims, reports, flags, users and the audit log from the other venue admin', async () => {
    const claim = await inconclusive();
    const flag = await Flag.create({ reportId: found._id, venueId: venueA._id, flaggerId: carol._id, reason: 'spam_or_fake' });
    await AuditLog.create({ venueId: venueA._id, adminId: admin._id, action: 'flag_dismissed', targetType: 'flag', targetId: flag._id });

    expect((await as(adminB, 'get', '/claims')).body.total).toBe(0);
    expect((await as(adminB, 'get', `/claims/${claim.id}`)).status).toBe(404);
    expect((await as(adminB, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'x' })).status).toBe(404);
    expect((await as(adminB, 'post', `/claims/${claim.id}/info-request`, { questions: ['Q'] })).status).toBe(404);
    expect((await as(adminB, 'get', '/reports')).body.items.map((r) => r.id)).toEqual([]);
    expect((await as(adminB, 'get', `/reports/${found.id}`)).status).toBe(404);
    expect((await as(adminB, 'post', `/reports/${found.id}/takedown`, { reason: 'x' })).status).toBe(404);
    expect((await as(adminB, 'get', '/flags')).body.total).toBe(0);
    expect((await as(adminB, 'post', `/flags/${flag.id}/resolve`, { outcome: 'dismissed' })).status).toBe(404);
    expect((await as(adminB, 'post', `/users/${alice.id}/restriction`, { reason: 'x' })).status).toBe(404);
    expect((await as(adminB, 'get', '/audit')).body.total).toBe(0);

    // nothing changed
    expect((await Claim.findById(claim.id)).status).toBe('inconclusive');
    expect((await Report.findById(found.id)).status).toBe('active');
    expect((await Flag.findById(flag.id)).status).toBe('open');
    expect(await User.countDocuments({ 'restrictions.0': { $exists: true } })).toBe(0);
  });

  it('ignores a venue id sent by the client', async () => {
    const res = await request(app).get(`/api/admin/reports?venueId=${venueA._id}`).set('Authorization', bearer(adminB));
    expect(res.body.items).toEqual([]);
  });

  it('does not let an admin restrict another admin', async () => {
    expect((await as(admin, 'post', `/users/${admin2.id}/restriction`, { reason: 'x' })).status).toBe(404);
  });
});

describe('overview', () => {
  it('counts reports, claims, flags and restrictions for this venue only', async () => {
    await inconclusive();
    await seed(outsider, { kind: 'found' });
    await Flag.create({ reportId: found._id, venueId: venueA._id, flaggerId: carol._id, reason: 'other' });
    const res = await as(admin, 'get', '/overview');
    expect(res.status).toBe(200);
    expect(res.body.reports.lost.active).toBe(1);
    expect(res.body.reports.found.active).toBe(1);
    expect(res.body).toMatchObject({ awaitingReview: 1, openFlags: 1, restrictedUsers: 0 });
    expect(res.body.claims.inconclusive).toBe(1);
  });
});

describe('claim review', () => {
  it('lists inconclusive claims, oldest first, without private details or emails', async () => {
    const first = await inconclusive();
    const other = await seed(bob, { kind: 'found', privateDetails: 'x, y' });
    const lost2 = await seed(carol, { kind: 'lost' });
    const second = await inconclusive({ claimantId: carol._id, foundReportId: other._id, lostReportId: lost2._id });
    await Claim.updateOne({ _id: first._id }, { $set: { updatedAt: new Date(Date.now() - 60000) } }, { timestamps: false });

    const res = await as(admin, 'get', '/claims');
    expect(res.status).toBe(200);
    expect(res.body.items.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(res.body.items[0]).toMatchObject({ claimantName: 'alice', ai: { outcome: 'inconclusive', supported: 1, contradicted: 0, total: 2 } });
    expect(res.text).not.toMatch(/SECRETWORD|4417|private\.example|passwordHash|privateDetails/);
  });

  it('rejects an unknown queue name', async () => {
    expect((await as(admin, 'get', '/claims?queue=everything')).status).toBe(400);
  });

  it('shows the full review, including private details, to an admin of the venue', async () => {
    const claim = await inconclusive();
    await seed(alice, { kind: 'found' }); // not a claim
    const res = await as(admin, 'get', `/claims/${claim.id}`);
    expect(res.status).toBe(200);
    const c = res.body.claim;
    expect(c.foundReport.privateDetails).toBe(SECRET);
    expect(c.rounds[0].answers).toEqual(['red case', 'a crack']);
    expect(c.aiAssessment.facts).toEqual([
      { text: 'dog photo on lock screen', status: 'supported', quote: 'a dog' },
      { text: 'IMEI ends 4417', status: 'not_addressed', quote: null },
    ]);
    expect(c.claimant).toMatchObject({ name: 'alice', history: { total: 1 } });
    expect(c.infoRequestsLeft).toBe(2);
    expect(res.text).not.toMatch(/private\.example|passwordHash/);
  });

  it('approves a claim: both reports are claimed and other undecided claims close', async () => {
    const claim = await inconclusive();
    const lost2 = await seed(carol, { kind: 'lost' });
    const rival = await inconclusive({ claimantId: carol._id, lostReportId: lost2._id, status: 'answering' });
    const res = await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'Matches the serial photo' });
    expect(res.status).toBe(200);
    expect(res.body.claim).toMatchObject({ status: 'verified', decision: { outcome: 'verified', note: 'Matches the serial photo', by: 'adm' } });
    expect((await Report.findById(found.id)).status).toBe('claimed');
    expect((await Report.findById(lost.id)).status).toBe('claimed');
    expect((await Claim.findById(rival.id)).status).toBe('closed');
    const log = await AuditLog.find();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'claim_approved', note: 'Matches the serial photo' });
    expect(log[0].venueId.equals(venueA._id)).toBe(true);
  });

  it('rejects a claim and leaves the reports active', async () => {
    const claim = await inconclusive();
    const res = await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'rejected', note: 'Details do not fit' });
    expect(res.status).toBe(200);
    expect((await Claim.findById(claim.id)).status).toBe('rejected');
    expect((await Report.findById(found.id)).status).toBe('active');
    expect((await AuditLog.findOne()).action).toBe('claim_rejected');
  });

  it('requires a note and a valid outcome', async () => {
    const claim = await inconclusive();
    expect((await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified' })).status).toBe(400);
    expect((await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: '  ' })).status).toBe(400);
    expect((await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'closed', note: 'x' })).status).toBe(400);
    expect((await Claim.findById(claim.id)).status).toBe('inconclusive');
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it.each(['answering', 'evaluating', 'verified', 'rejected', 'withdrawn', 'closed'])('cannot decide a claim that is %s', async (status) => {
    const claim = await inconclusive({ status });
    const res = await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'x' });
    expect(res.status).toBe(409);
    expect((await Claim.findById(claim.id)).status).toBe(status);
    expect((await Report.findById(found.id)).status).toBe('active');
  });

  it('lets only one of two simultaneous decisions win', async () => {
    const claim = await inconclusive();
    const [a, b] = await Promise.all([
      as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'yes' }),
      as(admin2, 'post', `/claims/${claim.id}/decision`, { outcome: 'rejected', note: 'no' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await AuditLog.countDocuments()).toBe(1);
    const final = (await Claim.findById(claim.id)).status;
    expect(['verified', 'rejected']).toContain(final);
    expect((await Report.findById(found.id)).status).toBe(final === 'verified' ? 'claimed' : 'active');
  });

  it('refuses to approve when the claimant lost report is no longer active', async () => {
    const claim = await inconclusive();
    await Report.updateOne({ _id: lost._id }, { status: 'closed' });
    const res = await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'x' });
    expect(res.status).toBe(409);
    expect((await Claim.findById(claim.id)).status).toBe('inconclusive');
  });

  it('closes the claim when the found item was claimed in the meantime', async () => {
    const claim = await inconclusive();
    await Report.updateOne({ _id: found._id }, { status: 'claimed' });
    const res = await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'verified', note: 'x' });
    expect(res.status).toBe(409);
    expect((await Claim.findById(claim.id)).status).toBe('closed');
    expect((await AuditLog.findOne()).action).toBe('claim_closed_unavailable');
  });

  it('keeps the admin note away from the claimant and the finder', async () => {
    const claim = await inconclusive();
    await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'rejected', note: 'INTERNALNOTE' });
    const mine = await request(app).get(`/api/claims/${claim.id}`).set('Authorization', bearer(alice));
    const list = await request(app).get('/api/claims/mine').set('Authorization', bearer(alice));
    const finder = await request(app).get(`/api/reports/${found.id}/claims`).set('Authorization', bearer(bob));
    for (const res of [mine, list, finder]) {
      expect(res.status).toBe(200);
      expect(res.text).not.toMatch(/INTERNALNOTE|decision|adm\b/);
    }
    expect(mine.body.claim.status).toBe('rejected');
  });

  it('shows decided claims in the decided queue', async () => {
    const claim = await inconclusive();
    await as(admin, 'post', `/claims/${claim.id}/decision`, { outcome: 'rejected', note: 'x' });
    expect((await as(admin, 'get', '/claims?queue=decided')).body.items.map((c) => c.id)).toEqual([claim.id]);
    expect((await as(admin, 'get', '/claims')).body.total).toBe(0);
  });
});

describe('asking for more information', () => {
  const ask = (id, questions = ['What colour is the case?'], user = admin) => as(user, 'post', `/claims/${id}/info-request`, { questions });

  it('puts the claim back with the claimant, who answers without the AI being called', async () => {
    const claim = await inconclusive();
    const res = await ask(claim.id, ['What colour is the case?', 'Any stickers?']);
    expect(res.status).toBe(200);
    expect(res.body.claim).toMatchObject({ status: 'answering', infoRequestsLeft: 1 });
    expect((await as(admin, 'get', '/claims?queue=awaiting')).body.items.map((c) => c.id)).toEqual([claim.id]);

    const view = await request(app).get(`/api/claims/${claim.id}`).set('Authorization', bearer(alice));
    expect(view.body.claim.message).toMatch(/administrator asked/i);
    expect(view.body.claim.rounds.at(-1)).toMatchObject({ kind: 'admin', questions: ['What colour is the case?', 'Any stickers?'], answers: null });

    const answered = await request(app)
      .post(`/api/claims/${claim.id}/answers`)
      .set('Authorization', bearer(alice))
      .send({ answers: ['Blue', 'One cat sticker'] });
    expect(answered.status).toBe(200);
    expect(answered.body.claim.status).toBe('inconclusive');
    expect(ai.evaluateCalls).toHaveLength(0);

    const detail = await as(admin, 'get', `/claims/${claim.id}`);
    expect(detail.body.claim.rounds.at(-1).answers).toEqual(['Blue', 'One cat sticker']);
    expect((await as(admin, 'get', '/claims')).body.items.map((c) => c.id)).toEqual([claim.id]);
  });

  it('allows at most two requests per claim, even at the same time', async () => {
    const claim = await inconclusive();
    const results = await Promise.all([ask(claim.id), ask(claim.id, ['Another?'], admin2), ask(claim.id, ['Third?'])]);
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    await Claim.updateOne({ _id: claim._id }, { status: 'inconclusive', adminInfoRequests: 0 });
    expect((await ask(claim.id)).status).toBe(200);
    await Claim.updateOne({ _id: claim._id }, { status: 'inconclusive' });
    expect((await ask(claim.id)).status).toBe(200);
    await Claim.updateOne({ _id: claim._id }, { status: 'inconclusive' });
    const third = await ask(claim.id);
    expect(third.status).toBe(409);
    expect(third.body.error).toMatch(/at most 2/);
  });

  it('validates the questions and only works on claims under review', async () => {
    const claim = await inconclusive();
    expect((await ask(claim.id, [])).status).toBe(400);
    expect((await ask(claim.id, ['x'.repeat(201)])).status).toBe(400);
    expect((await ask(claim.id, ['a', 'b', 'c', 'd'])).status).toBe(400);
    expect((await as(admin, 'post', `/claims/${claim.id}/info-request`, {})).status).toBe(400);
    const done = await inconclusive({ status: 'rejected', claimantId: carol._id });
    expect((await ask(done.id)).status).toBe(409);
  });

  it('records the questions in the audit log', async () => {
    const claim = await inconclusive();
    await ask(claim.id, ['One?', 'Two?']);
    expect(await AuditLog.findOne()).toMatchObject({ action: 'claim_info_requested', note: 'One? | Two?' });
  });
});

describe('reports', () => {
  it('lists the venue reports with filters, never private details or emails', async () => {
    await seed(carol, { kind: 'found', category: 'keys', status: 'claimed' });
    const all = await as(admin, 'get', '/reports');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.text).not.toMatch(/SECRETWORD|private\.example|privateDetails/);
    expect((await as(admin, 'get', '/reports?kind=found&status=active')).body.items).toHaveLength(1);
    expect((await as(admin, 'get', '/reports?category=keys')).body.items).toHaveLength(1);
    expect((await as(admin, 'get', '/reports?kind=sideways')).status).toBe(400);
  });

  it('filters to flagged reports', async () => {
    await Flag.create({ reportId: lost._id, venueId: venueA._id, flaggerId: carol._id, reason: 'inappropriate' });
    const res = await as(admin, 'get', '/reports?flagged=true');
    expect(res.body.items.map((r) => r.id)).toEqual([lost.id]);
    expect(res.body.items[0].openFlags).toBe(1);
  });

  it('pages results', async () => {
    for (let i = 0; i < 22; i += 1) await seed(carol, { kind: 'lost' });
    const one = await as(admin, 'get', '/reports?page=1');
    const two = await as(admin, 'get', '/reports?page=2');
    expect(one.body.items).toHaveLength(20);
    expect(one.body.hasMore).toBe(true);
    expect(two.body.items).toHaveLength(4);
    expect(two.body.hasMore).toBe(false);
  });

  it('shows one report with its flags', async () => {
    await Flag.create({ reportId: lost._id, venueId: venueA._id, flaggerId: carol._id, reason: 'spam_or_fake', note: 'looks fake' });
    const res = await as(admin, 'get', `/reports/${lost.id}`);
    expect(res.status).toBe(200);
    expect(res.body.flags[0]).toMatchObject({ reason: 'spam_or_fake', note: 'looks fake', by: 'carol', status: 'open' });
    expect(res.text).not.toMatch(/private\.example/);
  });

  it('takes a report down: closes it and its claims, and resolves its flags', async () => {
    const claim = await inconclusive();
    await Flag.create({ reportId: found._id, venueId: venueA._id, flaggerId: carol._id, reason: 'spam_or_fake' });
    const res = await as(admin, 'post', `/reports/${found.id}/takedown`, { reason: 'Not a real item' });
    expect(res.status).toBe(200);
    expect(res.body.report).toMatchObject({ status: 'closed', removedByAdmin: true });
    expect((await Claim.findById(claim.id)).status).toBe('closed');
    expect((await Flag.findOne()).status).toBe('actioned');
    expect(await AuditLog.findOne()).toMatchObject({ action: 'report_taken_down', note: 'Not a real item' });
    // the owner sees that it was removed, not why
    const mine = await request(app).get(`/api/reports/${found.id}`).set('Authorization', bearer(bob));
    expect(mine.body.report).toMatchObject({ status: 'closed', removedByAdmin: true });
    expect(mine.text).not.toMatch(/Not a real item|moderation/);
  });

  it('needs a reason and an active report', async () => {
    expect((await as(admin, 'post', `/reports/${found.id}/takedown`, {})).status).toBe(400);
    await Report.updateOne({ _id: found._id }, { status: 'claimed' });
    expect((await as(admin, 'post', `/reports/${found.id}/takedown`, { reason: 'x' })).status).toBe(409);
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

describe('flagging', () => {
  const flag = (user, body) => request(app).post('/api/flags').set('Authorization', bearer(user)).send(body);

  it('lets a user flag another user report once', async () => {
    const res = await flag(carol, { reportId: found.id, reason: 'spam_or_fake', note: 'odd' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect((await flag(carol, { reportId: found.id, reason: 'other' })).status).toBe(409);
    expect(await Flag.countDocuments()).toBe(1);
  });

  it('refuses your own report, other venues, inactive reports, admins and bad input', async () => {
    expect((await flag(bob, { reportId: found.id, reason: 'other' })).status).toBe(404);
    expect((await flag(outsider, { reportId: found.id, reason: 'other' })).status).toBe(404);
    const done = await seed(bob, { kind: 'found', status: 'claimed' });
    expect((await flag(carol, { reportId: done.id, reason: 'other' })).status).toBe(404);
    expect((await flag(carol, { reportId: oid(), reason: 'other' })).status).toBe(404);
    expect((await flag(admin, { reportId: found.id, reason: 'other' })).status).toBe(403);
    expect((await flag(carol, { reportId: found.id, reason: 'rude' })).status).toBe(400);
    expect((await flag(carol, { reportId: 'x', reason: 'other' })).status).toBe(400);
    expect((await request(app).post('/api/flags').send({ reportId: found.id, reason: 'other' })).status).toBe(401);
    expect(await Flag.countDocuments()).toBe(0);
  });

  it('shows open flags to the admin, who can dismiss or action them', async () => {
    await flag(carol, { reportId: found.id, reason: 'inappropriate', note: 'rude photo' });
    const list = await as(admin, 'get', '/flags');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ reason: 'inappropriate', note: 'rude photo', by: 'carol', report: { id: found.id } });
    expect(list.text).not.toMatch(/SECRETWORD|private\.example/);

    const id = list.body.items[0].id;
    const res = await as(admin, 'post', `/flags/${id}/resolve`, { outcome: 'dismissed', note: 'fine' });
    expect(res.status).toBe(200);
    expect(res.body.flag.status).toBe('dismissed');
    expect((await as(admin, 'post', `/flags/${id}/resolve`, { outcome: 'actioned' })).status).toBe(409);
    expect((await as(admin, 'get', '/flags')).body.total).toBe(0);
    expect((await as(admin, 'get', '/flags?status=dismissed')).body.total).toBe(1);
    expect(await AuditLog.findOne()).toMatchObject({ action: 'flag_dismissed' });
  });

  it('never shows the flagger anything but a confirmation', async () => {
    const res = await flag(carol, { reportId: found.id, reason: 'other' });
    expect(Object.keys(res.body)).toEqual(['ok']);
  });
});

describe('restrictions', () => {
  const restrict = (id = carol.id, user = admin) => as(user, 'post', `/users/${id}/restriction`, { reason: 'Repeated fake reports' });
  const post = (user, path, body) => request(app).post(path).set('Authorization', bearer(user)).send(body);

  it('restricts a user in this venue: no new reports, claims or flags, but they can still read their own', async () => {
    const res = await restrict();
    expect(res.status).toBe(201);
    expect(await AuditLog.findOne()).toMatchObject({ action: 'user_restricted' });

    const newReport = await post(carol, '/api/reports', { kind: 'lost', category: 'phone', description: 'x', occurredAt: new Date().toISOString() });
    expect(newReport.status).toBe(403);
    expect((await post(carol, '/api/claims', { foundReportId: found.id, lostReportId: (await seed(carol, { kind: 'lost' })).id })).status).toBe(403);
    expect((await post(carol, '/api/flags', { reportId: found.id, reason: 'other' })).status).toBe(403);
    expect((await request(app).get('/api/reports/mine').set('Authorization', bearer(carol))).status).toBe(200);
    expect((await request(app).get('/api/claims/mine').set('Authorization', bearer(carol))).status).toBe(200);
    expect(await Claim.countDocuments()).toBe(0);
  });

  it('does not affect anyone else, or the same user in another venue', async () => {
    await restrict();
    expect((await post(alice, '/api/flags', { reportId: found.id, reason: 'other' })).status).toBe(201);
    // carol moves to venue B: the venue A restriction does not follow her
    await User.updateOne({ _id: carol._id }, { venueId: venueB._id });
    const moved = await User.findById(carol.id);
    const target = await seed(outsider, { kind: 'found', venueId: venueB._id });
    expect((await post(moved, '/api/flags', { reportId: target.id, reason: 'other' })).status).toBe(201);
  });

  it('cannot be applied twice, and is listed without emails', async () => {
    expect((await restrict()).status).toBe(201);
    expect((await restrict()).status).toBe(409);
    const list = await as(admin, 'get', '/restrictions');
    expect(list.body.restrictions).toEqual([{ userId: carol.id, name: 'carol', reason: 'Repeated fake reports', at: expect.any(String) }]);
    expect(list.text).not.toMatch(/private\.example/);
    expect((await as(admin, 'get', '/overview')).body.restrictedUsers).toBe(1);
  });

  it('can be lifted by an admin of the venue only', async () => {
    await restrict();
    expect((await as(adminB, 'delete', `/users/${carol.id}/restriction`)).status).toBe(404);
    expect((await post(carol, '/api/flags', { reportId: found.id, reason: 'other' })).status).toBe(403);
    expect((await as(admin2, 'delete', `/users/${carol.id}/restriction`)).status).toBe(200);
    expect((await post(carol, '/api/flags', { reportId: found.id, reason: 'other' })).status).toBe(201);
    expect((await as(admin, 'delete', `/users/${carol.id}/restriction`)).status).toBe(404);
    expect((await AuditLog.find().sort({ createdAt: 1 })).map((e) => e.action)).toEqual(['user_restricted', 'restriction_lifted']);
  });

  it('never appears in user-facing responses', async () => {
    await restrict();
    const me = await request(app).get('/api/auth/me').set('Authorization', bearer(carol));
    expect(me.text).not.toMatch(/restriction|Repeated fake/);
  });

  it('needs a reason', async () => {
    expect((await as(admin, 'post', `/users/${carol.id}/restriction`, {})).status).toBe(400);
  });
});

describe('audit log', () => {
  it('records venue edits and lists them for this venue only, newest first', async () => {
    const patch = await request(app).patch(`/api/venues/${venueA.id}`).set('Authorization', bearer(admin)).send({ description: 'Main campus' });
    expect(patch.status).toBe(200);
    const area = await request(app).post(`/api/venues/${venueA.id}/areas`).set('Authorization', bearer(admin)).send({ name: 'Canteen' });
    expect(area.status).toBe(201);
    await request(app).patch(`/api/venues/${venueB.id}`).set('Authorization', bearer(adminB)).send({ description: 'Other' });

    const res = await as(admin, 'get', '/audit');
    expect(res.body.items.map((e) => e.action)).toEqual(['area_added', 'venue_updated']);
    expect(res.body.items[0]).toMatchObject({ admin: 'adm', note: 'Area: Canteen' });
    expect(res.text).not.toMatch(/private\.example/);
    expect((await as(adminB, 'get', '/audit')).body.total).toBe(1);
  });

  it('records nothing for a failed edit', async () => {
    const bad = await request(app).patch(`/api/venues/${venueA.id}`).set('Authorization', bearer(admin)).send({ name: '' });
    expect(bad.status).toBe(400);
    const other = await request(app).patch(`/api/venues/${venueB.id}`).set('Authorization', bearer(admin)).send({ description: 'x' });
    expect(other.status).toBe(403);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('has no way to change or delete entries through the API', async () => {
    const entry = await AuditLog.create({ venueId: venueA._id, adminId: admin._id, action: 'flag_dismissed', targetType: 'flag', targetId: oid() });
    for (const method of ['put', 'patch', 'delete', 'post']) {
      const res = await as(admin, method, `/audit/${entry.id}`, {});
      expect([404, 405]).toContain(res.status);
      expect((await as(admin, method, '/audit', {})).status).toBe(404);
    }
    expect(await AuditLog.countDocuments()).toBe(1);
  });
});

describe('the AI verdict path still works alongside admin review', () => {
  it('sends an inconclusive claim made through the normal flow to the review queue', async () => {
    const open = await request(app).post('/api/claims').set('Authorization', bearer(alice)).send({ foundReportId: found.id, lostReportId: lost.id });
    expect(open.status).toBe(201);
    ai.evaluateResult = () => verdict('inconclusive');
    const ans = await request(app).post(`/api/claims/${open.body.claim.id}/answers`).set('Authorization', bearer(alice)).send({ answers: ['a', 'b', 'c', 'd'] });
    expect(ans.body.claim.status).toBe('inconclusive');
    const queue = await as(admin, 'get', '/claims');
    expect(queue.body.items.map((c) => c.id)).toEqual([open.body.claim.id]);
  });
});
