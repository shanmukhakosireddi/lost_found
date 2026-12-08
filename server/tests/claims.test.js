const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const config = require('../src/config');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const Report = require('../src/models/Report');
const Claim = require('../src/models/Claim');
const { HttpError } = require('../src/utils/httpError');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { createFakeStorage } = require('./helpers/images');
const { createFakeAi, needsMore, verdict } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();
const SECRET = 'dog photo on lock screen, IMEI ends 4417 SECRETWORD';

let ai;
let app;
let venueA;
let venueB;
let alice; // lost the phone
let bob; // found the phone
let carol; // another claimant
let admin;
let outsider; // in another venue
let lost;
let found;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
  await Claim.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await clearDb();
  ai = createFakeAi();
  app = createApp({ imageStorage: createFakeStorage(), aiClient: ai });
  venueA = await Venue.create({ name: 'Campus A', type: 'college', areas: [{ name: 'Library' }] });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Hall' }] });
  const mk = (name, extra = {}) => User.create({ name, email: `${name}@x.com`, passwordHash: 'x', venueId: venueA._id, ...extra });
  [alice, bob, carol] = await Promise.all([mk('alice'), mk('bob'), mk('carol')]);
  admin = await mk('adm', { role: 'admin' });
  outsider = await mk('out', { venueId: venueB._id });
  lost = await seed(alice, { kind: 'lost' });
  found = await seed(bob, { kind: 'found', privateDetails: SECRET });
});
afterEach(() => jest.restoreAllMocks());

function seed(user, over = {}) {
  return Report.create({ kind: 'lost', userId: user._id, venueId: venueA._id, category: 'phone', description: 'Black phone', occurredAt: new Date(), ...over });
}
const claimIt = (user, body, a = app) => request(a).post('/api/claims').set('Authorization', bearer(user)).send(body);
const open = (user = alice, f = found, l = lost) => claimIt(user, { foundReportId: f.id, lostReportId: l.id });
const answer = (user, id, answers = ['a1', 'a2', 'a3', 'a4']) => request(app).post(`/api/claims/${id}/answers`).set('Authorization', bearer(user)).send({ answers });
const getClaim = (user, id) => request(app).get(`/api/claims/${id}`).set('Authorization', bearer(user));
const fresh = async () => {
  const res = await open();
  expect(res.status).toBe(201);
  return res.body.claim.id;
};
const stored = (id) => Claim.findById(id).select('+evaluations');

describe('starting a claim', () => {
  it('creates a claim with the fixed first round and shows only the public part of the item', async () => {
    const res = await open();
    expect(res.status).toBe(201);
    const c = res.body.claim;
    expect(c).toMatchObject({ status: 'answering', currentRound: 0, adaptiveRoundsLeft: 3, message: 'Answer the questions below.' });
    expect(c.rounds).toEqual([{ kind: 'predefined', questions: expect.any(Array), answers: null }]);
    expect(c.rounds[0].questions).toHaveLength(4);
    expect(c.report).toMatchObject({ id: found.id, kind: 'found', category: 'phone' });
    expect(res.text).not.toMatch(/SECRETWORD|4417|dog photo|privateDetails|finderId|userId|claimantId|evaluations/);
    expect(ai.startCalls).toEqual(['phone']);
    // the AI service is told what to aim the questions at, but the claimant is never told
    expect(ai.startDetails).toEqual([SECRET]);
    const doc = await Claim.findById(c.id);
    expect(doc.claimantId.toString()).toBe(alice.id);
    expect(doc.finderId.toString()).toBe(bob.id);
  });

  it('needs a login and a user role', async () => {
    const body = { foundReportId: found.id, lostReportId: lost.id };
    expect((await request(app).post('/api/claims').send(body)).status).toBe(401);
    expect((await claimIt(admin, body)).status).toBe(403);
    expect(await Claim.countDocuments()).toBe(0);
  });

  it('validates ids', async () => {
    expect((await claimIt(alice, {})).status).toBe(400);
    expect((await claimIt(alice, { foundReportId: 'x', lostReportId: lost.id })).status).toBe(400);
    expect((await claimIt(alice, { foundReportId: found.id, lostReportId: { $ne: null } })).status).toBe(400);
  });

  it('refuses a user who has not joined a venue', async () => {
    const drifter = await User.create({ name: 'd', email: 'd@x.com', passwordHash: 'x' });
    expect((await claimIt(drifter, { foundReportId: found.id, lostReportId: lost.id })).status).toBe(409);
  });

  it.each([
    ['a lost report that is not yours', async () => ({ lostReportId: (await seed(carol, { kind: 'lost' })).id })],
    ['a lost report that does not exist', async () => ({ lostReportId: oid() })],
    ['a "lost" report that is really a found one', async () => ({ lostReportId: (await seed(alice, { kind: 'found' })).id })],
    ['a withdrawn lost report', async () => ({ lostReportId: (await seed(alice, { kind: 'lost', status: 'closed' })).id })],
    ['a found report in another venue', async () => ({ foundReportId: (await seed(outsider, { kind: 'found', venueId: venueB._id })).id })],
    ['a found report of another category', async () => ({ foundReportId: (await seed(bob, { kind: 'found', category: 'keys' })).id })],
    ['a found report that is no longer active', async () => ({ foundReportId: (await seed(bob, { kind: 'found', status: 'claimed' })).id })],
    ['your own found report', async () => ({ foundReportId: (await seed(alice, { kind: 'found' })).id })],
    ['a lost report as the target', async () => ({ foundReportId: (await seed(bob, { kind: 'lost' })).id })],
    ['a found report that does not exist', async () => ({ foundReportId: oid() })],
  ])('looks like "not found" for %s', async (_name, change) => {
    const res = await claimIt(alice, { foundReportId: found.id, lostReportId: lost.id, ...(await change()) });
    expect(res.status).toBe(404);
    expect(await Claim.countDocuments()).toBe(0);
    expect(ai.startCalls).toHaveLength(0);
  });

  it('allows one attempt per item, even after a rejection or a withdrawal', async () => {
    const id = await fresh();
    expect((await open()).status).toBe(409);
    ai.evaluateResult = () => verdict('rejected', 'contradicted');
    await answer(alice, id);
    expect((await getClaim(alice, id)).body.claim.status).toBe('rejected');
    expect((await open()).status).toBe(409);

    const other = await seed(bob, { kind: 'found', privateDetails: 'a, b, c' });
    const second = await open(alice, other);
    await request(app).delete(`/api/claims/${second.body.claim.id}`).set('Authorization', bearer(alice));
    expect((await open(alice, other)).status).toBe(409);
  });

  it('caps open claims per user', async () => {
    for (let i = 0; i < config.maxOpenClaims; i += 1) {
      expect((await open(alice, await seed(bob, { kind: 'found' }))).status).toBe(201);
    }
    const res = await open(alice, found);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/at most/);
    // finishing one frees a slot
    const [one] = await Claim.find({ claimantId: alice._id });
    await request(app).delete(`/api/claims/${one.id}`).set('Authorization', bearer(alice));
    expect((await open(alice, found)).status).toBe(201);
  });

  it('creates nothing when the AI service is down', async () => {
    ai.failStart = true;
    const res = await open();
    expect(res.status).toBe(503);
    expect(await Claim.countDocuments()).toBe(0);
  });

  it('rate-limits claim requests', async () => {
    const limited = createApp({ imageStorage: createFakeStorage(), aiClient: ai, claimRateLimitMax: 2 });
    const bad = { foundReportId: oid(), lostReportId: lost.id };
    expect((await claimIt(alice, bad, limited)).status).toBe(404);
    expect((await claimIt(alice, bad, limited)).status).toBe(404);
    expect((await claimIt(alice, bad, limited)).status).toBe(429);
  });
});

describe('reading a claim', () => {
  it('belongs to the claimant alone', async () => {
    const id = await fresh();
    expect((await getClaim(alice, id)).status).toBe(200);
    expect((await getClaim(bob, id)).status).toBe(404); // the finder
    expect((await getClaim(carol, id)).status).toBe(404);
    expect((await getClaim(outsider, id)).status).toBe(404);
    expect((await getClaim(admin, id)).status).toBe(403);
    expect((await request(app).get(`/api/claims/${id}`)).status).toBe(401);
    expect((await getClaim(alice, oid())).status).toBe(404);
    expect((await getClaim(alice, 'nope')).status).toBe(404);
  });

  it('lists only my claims', async () => {
    const id = await fresh();
    await open(carol);
    const mine = await request(app).get('/api/claims/mine').set('Authorization', bearer(alice));
    expect(mine.body.claims.map((c) => c.id)).toEqual([id]);
    expect(mine.body.claims[0].report.id).toBe(found.id);
    expect(mine.text).not.toMatch(/SECRETWORD|4417|finderId|userId/);
    expect((await request(app).get('/api/claims/mine').set('Authorization', bearer(admin))).status).toBe(403);
    expect((await request(app).get('/api/claims/mine').set('Authorization', bearer(bob))).body.claims).toEqual([]);
  });
});

describe('answering and the decision', () => {
  it('verifies: marks both reports claimed, closes other open claims, and tells the claimant nothing specific', async () => {
    const id = await fresh();
    const rival = (await open(carol, found, await seed(carol, { kind: 'lost' }))).body.claim.id;
    ai.evaluateResult = () => verdict('verified', 'enough_supported');
    const res = await answer(alice, id);
    expect(res.status).toBe(200);
    expect(res.body.claim).toMatchObject({ status: 'verified', currentRound: null });
    expect(res.body.claim.message).toMatch(/matched/);
    expect(res.text).not.toMatch(/SECRETWORD|4417|dog photo|supported|contradicted|quote|f1|facts/);

    expect((await Report.findById(found.id)).status).toBe('claimed');
    expect((await Report.findById(lost.id)).status).toBe('claimed');
    expect((await Claim.findById(rival)).status).toBe('closed');

    // what the AI saw: everything it needs, in one stateless request
    expect(ai.evaluateCalls).toHaveLength(1);
    expect(ai.evaluateCalls[0]).toEqual({
      category: 'phone',
      private_details: SECRET,
      rounds: [{ questions: expect.any(Array), answers: ['a1', 'a2', 'a3', 'a4'] }],
      rounds_left: 3,
    });
    // and what we kept for the admin
    const doc = await stored(id);
    expect(doc.evaluations).toHaveLength(1);
    expect(doc.evaluations[0]).toMatchObject({ outcome: 'verified', model: 'test/model', promptVersion: 'test-v1' });
    expect(doc.evaluations[0].facts[0]).toMatchObject({ text: 'dog photo on lock screen', status: 'supported' });
    expect((await Claim.findById(id)).evaluations).toBeUndefined(); // not selected by default
  });

  it('rejects without touching the reports, and says so generically', async () => {
    const id = await fresh();
    ai.evaluateResult = () => verdict('rejected', 'contradicted');
    const res = await answer(alice, id);
    expect(res.body.claim).toMatchObject({ status: 'rejected', message: 'We could not verify that this item is yours.' });
    expect(res.text).not.toMatch(/contradict|dog|SECRETWORD/);
    expect((await Report.findById(found.id)).status).toBe('active');
    expect((await Report.findById(lost.id)).status).toBe('active');
  });

  it('leaves an inconclusive claim for an administrator', async () => {
    const id = await fresh();
    ai.evaluateResult = () => verdict('inconclusive', 'too_few_details');
    const res = await answer(alice, id);
    expect(res.body.claim.status).toBe('inconclusive');
    expect(res.body.claim.message).toMatch(/administrator will review/);
    expect((await Report.findById(found.id)).status).toBe('active');
  });

  it('asks follow-up rounds, passing the remaining count each time, and stops after three', async () => {
    const id = await fresh();
    const left = [];
    ai.evaluateResult = (payload) => {
      left.push(payload.rounds_left);
      return needsMore(payload.rounds.length); // the service would never ask more at 0, so we must not either
    };
    let res = await answer(alice, id);
    expect(res.body.claim).toMatchObject({ status: 'answering', currentRound: 1, adaptiveRoundsLeft: 2 });
    expect(res.body.claim.rounds[1]).toEqual({ kind: 'adaptive', questions: ['Follow-up 1a?', 'Follow-up 1b?'], answers: null });
    res = await answer(alice, id, ['b1', 'b2']);
    expect(res.body.claim).toMatchObject({ status: 'answering', currentRound: 2, adaptiveRoundsLeft: 1 });
    res = await answer(alice, id, ['c1', 'c2']);
    expect(res.body.claim).toMatchObject({ currentRound: 3, adaptiveRoundsLeft: 0 });
    res = await answer(alice, id, ['d1', 'd2']);
    expect(left).toEqual([3, 2, 1, 0]);
    // still "needs more" with nothing left: never a fifth round, a person decides
    expect(res.body.claim).toMatchObject({ status: 'inconclusive', currentRound: null });
    const doc = await Claim.findById(id);
    expect(doc.rounds).toHaveLength(4);
    expect(doc.adaptiveRoundsUsed).toBe(3);
    expect((await stored(id)).evaluations).toHaveLength(4);
    // the AI got the whole history each time
    expect(ai.evaluateCalls.at(-1).rounds.map((r) => r.answers.length)).toEqual([4, 2, 2, 2]);
    expect((await answer(alice, id, ['x'])).status).toBe(409);
  });

  it('treats "needs more" with no usable questions as inconclusive', async () => {
    const id = await fresh();
    ai.evaluateResult = () => ({ ...needsMore(), next_questions: [] });
    expect((await answer(alice, id)).body.claim.status).toBe('inconclusive');
  });

  it('never accepts more than three new questions per round', async () => {
    const id = await fresh();
    ai.evaluateResult = () => ({ ...needsMore(), next_questions: ['a?', 'b?', 'c?', 'd?', 'e?'] });
    expect((await answer(alice, id)).body.claim.rounds[1].questions).toEqual(['a?', 'b?', 'c?']);
  });

  it('checks the answers it is given', async () => {
    const id = await fresh();
    expect((await answer(alice, id, ['only one'])).status).toBe(400);
    expect((await answer(alice, id, ['a', 'b', 'c', ' '])).status).toBe(400);
    expect((await answer(alice, id, ['a', 'b', 'c', 'x'.repeat(501)])).status).toBe(400);
    expect((await answer(alice, id, 'text')).status).toBe(400);
    expect((await answer(alice, id, [1, 2, 3, 4])).status).toBe(400);
    expect(ai.evaluateCalls).toHaveLength(0);
    expect((await Claim.findById(id)).rounds[0].answers).toBeUndefined();
  });

  it("is only possible for the claimant, and only while it is waiting for answers", async () => {
    const id = await fresh();
    expect((await answer(bob, id)).status).toBe(404);
    expect((await answer(carol, id)).status).toBe(404);
    expect((await answer(admin, id)).status).toBe(403);
    expect((await request(app).post(`/api/claims/${id}/answers`).send({ answers: ['a'] })).status).toBe(401);
    ai.evaluateResult = () => verdict('rejected');
    await answer(alice, id);
    expect((await answer(alice, id)).status).toBe(409); // already decided
    expect(ai.evaluateCalls).toHaveLength(1);
  });

  it('goes back to answering, with the answers cleared, when the AI service fails', async () => {
    const id = await fresh();
    ai.failEvaluate = new HttpError(503, 'The matching service is unavailable. Please try again shortly.');
    const bad = await answer(alice, id);
    expect(bad.status).toBe(503);
    const doc = await Claim.findById(id);
    expect(doc.status).toBe('answering');
    expect(doc.rounds[0].answers).toBeUndefined();
    expect(doc.rounds[0].answeredAt).toBeUndefined();
    expect(doc.adaptiveRoundsUsed).toBe(0);
    ai.failEvaluate = null;
    ai.evaluateResult = () => verdict('verified');
    expect((await answer(alice, id)).body.claim.status).toBe('verified');
  });

  it('treats an unknown outcome from the AI service as a failure, not a decision', async () => {
    const id = await fresh();
    ai.evaluateResult = () => ({ outcome: 'approved!' });
    expect((await answer(alice, id)).status).toBe(502);
    expect((await Claim.findById(id)).status).toBe('answering');
  });

  it('runs only one evaluation when answers are submitted twice at once', async () => {
    const id = await fresh();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    ai.evaluateResult = async () => {
      await gate;
      return verdict('rejected');
    };
    const first = answer(alice, id).then((r) => r); // supertest only sends once .then is called
    await new Promise((r) => setTimeout(r, 150));
    expect((await getClaim(alice, id)).body.claim).toMatchObject({ status: 'evaluating', message: 'Checking your answers…' });
    const second = await answer(alice, id);
    expect(second.status).toBe(409);
    release();
    expect((await first).body.claim.status).toBe('rejected');
    expect(ai.evaluateCalls).toHaveLength(1);
  });

  it('lets the claimant try again if a crash left an evaluation hanging', async () => {
    const id = await fresh();
    await Claim.updateOne({ _id: id }, { $set: { status: 'evaluating', 'rounds.0.answers': ['a', 'b', 'c', 'd'] } });
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    await Claim.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { updatedAt: tenMinutesAgo } });
    const res = await getClaim(alice, id);
    expect(res.body.claim.status).toBe('answering');
    expect(res.body.claim.rounds[0].answers).toBeNull();
    // a recent evaluation is left alone
    await Claim.updateOne({ _id: id }, { $set: { status: 'evaluating' } });
    expect((await getClaim(alice, id)).body.claim.status).toBe('evaluating');
  });

  it('closes the claim when the item is gone, without asking the AI service', async () => {
    const id = await fresh();
    await Report.updateOne({ _id: found._id }, { $set: { status: 'closed' } });
    const res = await answer(alice, id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This item is no longer available.');
    expect((await Claim.findById(id)).status).toBe('closed');
    expect(ai.evaluateCalls).toHaveLength(0);
  });

  it('does not let two claimants both win the same item', async () => {
    const id = await fresh();
    const carolLost = await seed(carol, { kind: 'lost' });
    const rival = (await open(carol, found, carolLost)).body.claim.id;
    // while Alice is being checked, Carol's claim is verified first
    ai.evaluateResult = async () => {
      await Report.updateOne({ _id: found._id }, { $set: { status: 'claimed' } });
      return verdict('verified');
    };
    const res = await answer(alice, id);
    expect(res.body.claim.status).toBe('closed');
    expect((await Report.findById(lost.id)).status).toBe('active'); // Alice's report was not touched
    void rival;
  });
});

describe('withdrawing', () => {
  it('works while answering, and only for the claimant', async () => {
    const id = await fresh();
    const del = (u) => request(app).delete(`/api/claims/${id}`).set('Authorization', bearer(u));
    expect((await del(bob)).status).toBe(404);
    expect((await del(admin)).status).toBe(403);
    const res = await del(alice);
    expect(res.body.claim).toMatchObject({ status: 'withdrawn', message: 'You withdrew this claim.' });
    expect((await del(alice)).status).toBe(409);
    expect((await answer(alice, id)).status).toBe(409);
  });

  it('is not possible after a decision', async () => {
    const id = await fresh();
    ai.evaluateResult = () => verdict('verified');
    await answer(alice, id);
    expect((await request(app).delete(`/api/claims/${id}`).set('Authorization', bearer(alice))).status).toBe(409);
    expect((await Claim.findById(id)).status).toBe('verified');
  });
});

describe("the finder's view", () => {
  const view = (user, id = found.id) => request(app).get(`/api/reports/${id}/claims`).set('Authorization', bearer(user));

  it('shows how far each claim has got, and nothing about who or what was answered', async () => {
    const a = await fresh();
    await open(carol, found, await seed(carol, { kind: 'lost' }));
    ai.evaluateResult = () => verdict('inconclusive');
    await answer(alice, a);
    const res = await view(bob);
    expect(res.status).toBe(200);
    expect(res.body.claims.map((c) => c.status).sort()).toEqual(['in_progress', 'under_review']);
    expect(Object.keys(res.body.claims[0]).sort()).toEqual(['createdAt', 'id', 'status']);
    expect(res.text).not.toMatch(/alice|carol|claimant|answers|SECRETWORD|dog photo/);
  });

  it('is for the finder alone, and only for found reports', async () => {
    await fresh();
    expect((await view(alice)).status).toBe(404); // the claimant is not the finder
    expect((await view(carol)).status).toBe(404);
    expect((await view(admin)).status).toBe(403);
    expect((await view(alice, lost.id)).status).toBe(404); // a lost report has no claims
    expect((await view(bob, oid())).status).toBe(404);
    expect((await request(app).get(`/api/reports/${found.id}/claims`)).status).toBe(401);
  });

  it('maps every status to a finder-safe word', async () => {
    const id = await fresh();
    const words = {};
    for (const status of ['answering', 'evaluating', 'verified', 'inconclusive', 'rejected', 'withdrawn', 'closed']) {
      await Claim.updateOne({ _id: id }, { $set: { status } });
      words[status] = (await view(bob)).body.claims[0].status;
    }
    expect(words).toEqual({ answering: 'in_progress', evaluating: 'in_progress', verified: 'verified', inconclusive: 'under_review', rejected: 'rejected', withdrawn: 'withdrawn', closed: 'closed' });
  });
});

describe('private details never leave through any claimant-facing response', () => {
  it('stays out of every response across a whole claim', async () => {
    const bodies = [];
    const create = await open();
    bodies.push(create.text);
    const id = create.body.claim.id;
    ai.evaluateResult = (p) => (p.rounds.length < 2 ? needsMore(1) : verdict('rejected'));
    bodies.push((await answer(alice, id)).text, (await getClaim(alice, id)).text, (await answer(alice, id, ['x', 'y'])).text);
    bodies.push((await request(app).get('/api/claims/mine').set('Authorization', bearer(alice))).text);
    bodies.push((await request(app).get(`/api/reports/${lost.id}/matches`).set('Authorization', bearer(alice))).text);
    for (const text of bodies) expect(text).not.toMatch(/SECRETWORD|4417|dog photo|evaluations|privateDetails/);
    expect(bodies).toHaveLength(6);
  });
});
