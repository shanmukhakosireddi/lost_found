const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const Report = require('../src/models/Report');
const { embedReport } = require('../src/services/embedding');
const { HttpError } = require('../src/utils/httpError');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { jpeg, createFakeStorage } = require('./helpers/images');
const { createFakeAi, signals } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();

let ai;
let app;
let venueA;
let venueB;
let library;
let cafeteria;
let alice;
let bob;
let admin;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {}); // failure paths log on purpose
  await clearDb();
  ai = createFakeAi();
  app = createApp({ imageStorage: createFakeStorage(), aiClient: ai });
  venueA = await Venue.create({
    name: 'Campus A',
    type: 'college',
    areas: [{ name: 'Library', zones: [{ name: 'Reading Hall' }] }, { name: 'Cafeteria' }, { name: 'Old Wing', archived: true }],
  });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Main Hall' }] });
  [library, cafeteria] = venueA.areas;
  alice = await User.create({ name: 'Alice', email: 'alice@x.com', passwordHash: 'x', venueId: venueA._id });
  bob = await User.create({ name: 'Bob', email: 'bob@x.com', passwordHash: 'x', venueId: venueA._id });
  admin = await User.create({ name: 'Adm', email: 'adm@x.com', passwordHash: 'x', role: 'admin', venueId: venueA._id });
});

const seed = (user, over = {}) =>
  Report.create({
    kind: 'lost',
    userId: user._id,
    venueId: venueA._id,
    category: 'phone',
    description: 'Black phone',
    occurredAt: new Date(),
    embedState: 'done',
    ...over,
  });
const matchesOf = (user, id, a = app) => request(a).get(`/api/reports/${id}/matches`).set('Authorization', bearer(user));
const withVectors = (id) => Report.findById(id).select('+imageEmbedding +textEmbedding');

afterEach(() => jest.restoreAllMocks());

describe('access control', () => {
  it('needs a token, a user role, an existing own report and an active report', async () => {
    const mine = await seed(alice);
    const theirs = await seed(bob);
    expect((await request(app).get(`/api/reports/${mine.id}/matches`)).status).toBe(401);
    expect((await matchesOf(admin, mine.id)).status).toBe(403);
    expect((await matchesOf(alice, theirs.id)).status).toBe(404); // someone else's report looks nonexistent
    expect((await matchesOf(alice, oid())).status).toBe(404);
    expect((await matchesOf(alice, 'not-an-id')).status).toBe(404);
    const closed = await seed(alice, { status: 'closed' });
    expect((await matchesOf(alice, closed.id)).status).toBe(409);
    expect(ai.matchCalls).toHaveLength(0);
  });

  it('rate-limits match requests', async () => {
    const limited = createApp({ imageStorage: createFakeStorage(), aiClient: ai, matchRateLimitMax: 2 });
    const mine = await seed(alice);
    expect((await matchesOf(alice, mine.id, limited)).status).toBe(200);
    expect((await matchesOf(alice, mine.id, limited)).status).toBe(200);
    expect((await matchesOf(alice, mine.id, limited)).status).toBe(429);
  });
});

describe('embedding lifecycle', () => {
  const create = (fields, file) => {
    const req = request(app).post('/api/reports').set('Authorization', bearer(alice));
    for (const [k, v] of Object.entries(fields)) req.field(k, String(v));
    if (file) req.attach('images', file, { filename: 'p.jpg', contentType: 'image/jpeg' });
    return req;
  };

  it('embeds a new report in the background and caches vectors', async () => {
    const res = await create({ kind: 'lost', category: 'phone', description: 'Black phone' }, jpeg());
    expect(res.status).toBe(201);
    await app.locals.idle();
    const stored = await withVectors(res.body.report.id);
    expect(stored.embedState).toBe('done');
    expect(stored.imageEmbedding).toHaveLength(8);
    expect(stored.textEmbedding).toHaveLength(8);
    expect(ai.embedCalls).toHaveLength(1);
    expect(ai.embedCalls[0].text).toBe('Black phone'); // description only, no category label
    expect(ai.embedCalls[0].imageUrl).toMatch(/^https:\/\/img\.test\//);
  });

  it('skips the AI service when there is nothing to embed', async () => {
    const res = await create({ kind: 'lost', category: 'phone', areaId: library.id });
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(0);
    const stored = await withVectors(res.body.report.id);
    expect(stored.embedState).toBe('done');
    expect(stored.imageEmbedding).toBeUndefined();
  });

  it('still saves the report when embedding fails, and marks it failed', async () => {
    ai.failEmbed = true;
    const res = await create({ kind: 'lost', category: 'phone', description: 'Black phone' });
    expect(res.status).toBe(201);
    await app.locals.idle();
    expect((await Report.findById(res.body.report.id)).embedState).toBe('failed');
  });

  it('never exposes vectors or embedding internals to the owner', async () => {
    const res = await create({ kind: 'lost', category: 'phone', description: 'Black phone' }, jpeg());
    await app.locals.idle();
    const id = res.body.report.id;
    const bodies = [res.text, (await request(app).get(`/api/reports/${id}`).set('Authorization', bearer(alice))).text, (await request(app).get('/api/reports/mine').set('Authorization', bearer(alice))).text];
    for (const text of bodies) expect(text).not.toMatch(/embed|contentRev/i);
  });

  it('re-embeds when the description or photo changes, but not for other edits', async () => {
    const res = await create({ kind: 'lost', category: 'phone', description: 'Black phone' }, jpeg());
    await app.locals.idle();
    const id = res.body.report.id;
    const edit = (fields, file) => {
      const req = request(app).patch(`/api/reports/${id}`).set('Authorization', bearer(alice));
      for (const [k, v] of Object.entries(fields)) req.field(k, String(v));
      if (file) req.attach('images', file, { filename: 'p.jpg', contentType: 'image/jpeg' });
      return req;
    };

    await edit({ landmark: 'by the door' });
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(1); // unchanged

    await edit({ description: 'Black phone, red case' });
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(2);
    expect(ai.embedCalls[1].text).toBe('Black phone, red case');
    expect((await withVectors(id)).contentRev).toBe(1);

    await edit({ category: 'wallet_purse' }); // the vectors do not depend on the category
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(2);

    await edit({}, jpeg()); // an extra photo: only the first one is analysed, so nothing to redo
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(2);

    const [first, second] = (await Report.findById(id)).images;
    await edit({ removeImages: JSON.stringify([first.url]) }); // the second photo becomes the first
    await app.locals.idle();
    expect(ai.embedCalls).toHaveLength(3);
    expect(ai.embedCalls[2].imageUrl).toBe(second.url);

    await edit({ removeImages: JSON.stringify([second.url]) });
    await app.locals.idle();
    const stored = await withVectors(id);
    expect(stored.embedState).toBe('done');
    expect(stored.imageEmbedding).toBeUndefined(); // the photo is gone, so is its vector
    expect(stored.textEmbedding).toHaveLength(8);
  });

  it('does not let vectors from an outdated version overwrite a newer edit', async () => {
    const report = await seed(alice, { embedState: 'pending' });
    const stale = await Report.findById(report.id); // contentRev 0
    await Report.updateOne({ _id: report.id }, { $set: { contentRev: 1, embedState: 'pending' } }); // an edit happened meanwhile
    await embedReport(stale, ai);
    const stored = await withVectors(report.id);
    expect(stored.embedState).toBe('pending');
    expect(stored.textEmbedding).toBeUndefined();
  });
});

describe('candidate filter', () => {
  it('sends only same-venue, opposite-kind, active, same-category reports from other users', async () => {
    const query = await seed(alice);
    const good = await seed(bob, { kind: 'found' });
    await seed(bob, { kind: 'found', venueId: venueB._id }); // other venue
    await seed(bob, { kind: 'found', category: 'keys' }); // other category
    await seed(bob, { kind: 'lost' }); // same kind
    await seed(bob, { kind: 'found', status: 'closed' }); // not active
    await seed(bob, { kind: 'found', status: 'claimed' });
    await seed(alice, { kind: 'found' }); // your own report
    const res = await matchesOf(alice, query.id);
    expect(res.status).toBe(200);
    expect(ai.matchCalls).toHaveLength(1);
    expect(ai.matchCalls[0].candidates.map((c) => c.id)).toEqual([good.id]);
    expect(ai.matchCalls[0].query.id).toBe(query.id);
    expect(res.body.matches.map((m) => m.report.id)).toEqual([good.id]);
  });

  it('works the same way from the finder side', async () => {
    const query = await seed(alice, { kind: 'found' });
    const lost = await seed(bob, { kind: 'lost' });
    await seed(bob, { kind: 'found' });
    await matchesOf(alice, query.id);
    expect(ai.matchCalls[0].candidates.map((c) => c.id)).toEqual([lost.id]);
  });

  it('caps candidates at the 100 most recent', async () => {
    const query = await seed(alice);
    const docs = [];
    for (let i = 0; i < 105; i += 1) docs.push({ kind: 'found', userId: bob._id, venueId: venueA._id, category: 'phone', status: 'active', occurredAt: new Date(), embedState: 'done', createdAt: new Date(Date.now() - (105 - i) * 1000) });
    await Report.collection.insertMany(docs);
    await matchesOf(alice, query.id);
    expect(ai.matchCalls[0].candidates).toHaveLength(100);
  });

  it('returns an empty list without calling the AI service when there are no candidates', async () => {
    const query = await seed(alice);
    const res = await matchesOf(alice, query.id);
    expect(res.body.matches).toEqual([]);
    expect(res.body.meta.considered).toBe(0);
    expect(ai.matchCalls).toHaveLength(0);
  });
});

describe('what is sent to the AI service and what comes back', () => {
  it('sends vectors, coordinates and nearby areas (non-archived, as strings) but no user data', async () => {
    library.nearbyAreaIds = [cafeteria._id];
    await venueA.save();
    const query = await seed(alice, { imageEmbedding: [1, 2], textEmbedding: [3, 4], location: { areaId: library._id, coordinates: { lat: 12.5, lng: 77.5 } } });
    await seed(bob, { kind: 'found', privateDetails: 'serial SECRET-999' });
    await matchesOf(alice, query.id);
    const payload = ai.matchCalls[0];
    expect(payload.query.image_embedding).toEqual([1, 2]);
    expect(payload.query.location).toEqual({ area_id: library.id, zone_id: null, coordinates: { lat: 12.5, lng: 77.5 } });
    expect(payload.nearby_areas[library.id]).toEqual([cafeteria.id]);
    expect(Object.keys(payload.nearby_areas)).toHaveLength(2); // the archived area is left out
    const sent = JSON.stringify(payload);
    expect(sent).not.toMatch(/SECRET-999|privateDetails|userId|email/);
  });

  it("shows another user's report without private or precise data", async () => {
    const query = await seed(alice);
    const other = await seed(bob, {
      kind: 'found',
      description: 'Phone found near the desk',
      privateDetails: 'serial SECRET-999',
      location: { areaId: library._id, zoneId: library.zones[0]._id, coordinates: { lat: 12.123456, lng: 77.654321 }, landmark: 'behind the green statue' },
      image: { url: 'https://img.test/x.jpg', publicId: 'x' },
    });
    const res = await matchesOf(alice, query.id);
    expect(res.status).toBe(200);
    const [m] = res.body.matches;
    expect(m.report).toEqual({
      id: other.id,
      kind: 'found',
      category: 'phone',
      description: 'Phone found near the desk',
      imageUrl: 'https://img.test/x.jpg',
      imageUrls: ['https://img.test/x.jpg'],
      occurredAt: other.occurredAt.toISOString(),
      areaName: 'Library',
      zoneName: 'Reading Hall',
    });
    expect(res.text).not.toMatch(/SECRET-999|statue|12\.1234|77\.6543|lat|lng|userId|Bob|bob@x/);
    expect(m.score).toBe(90);
    expect(m.label).toBe('strong');
    expect(m.reasons).toEqual(expect.arrayContaining(['The photos look very similar', 'Reported in the same area', 'The descriptions look somewhat similar']));
    expect(m.signals).toHaveLength(3);
    expect(res.body.meta).toMatchObject({ kind: 'lost', considered: 1, stillAnalysing: 0, yourReportAnalysed: true, calibration: { image: 'default', text: 'default' } });
  });

  it('keeps the AI service order and ignores ids it was never sent', async () => {
    const query = await seed(alice);
    const a = await seed(bob, { kind: 'found' });
    const b = await seed(bob, { kind: 'found' });
    ai.matchResult = () => ({
      matches: [
        { id: b.id, score: 0.8, label: 'strong', time_factor: 1, coverage: 1, signals: signals() },
        { id: oid(), score: 0.7, label: 'possible', time_factor: 1, coverage: 1, signals: signals() },
        { id: a.id, score: 0.3, label: 'weak', time_factor: 0.5, coverage: 0.4, signals: signals({ image: { available: false, value: null }, location: { detail: 'other_area' } }) },
      ],
      calibration: {},
    });
    const res = await matchesOf(alice, query.id);
    expect(res.body.matches.map((m) => m.report.id)).toEqual([b.id, a.id]);
    const weak = res.body.matches[1];
    expect(weak.reasons).toEqual(expect.arrayContaining(['No photo comparison: one of the reports has no photo', 'Reported in a different part of the venue', 'The timing does not fit: it was found before it was lost']));
  });
});

describe('missing or failing embeddings', () => {
  it("retries the caller's own embedding before matching", async () => {
    const query = await seed(alice, { embedState: 'failed' });
    await matchesOf(alice, query.id);
    expect(ai.embedCalls).toHaveLength(1);
    const stored = await withVectors(query.id);
    expect(stored.embedState).toBe('done');
    expect(stored.textEmbedding).toHaveLength(8);
  });

  it('still answers, and says so, when the retry fails too', async () => {
    const query = await seed(alice, { embedState: 'failed' });
    await seed(bob, { kind: 'found' });
    ai.failEmbed = true;
    const res = await matchesOf(alice, query.id);
    expect(res.status).toBe(200);
    expect(res.body.meta.yourReportAnalysed).toBe(false);
    expect(ai.matchCalls[0].query.image_embedding).toBeNull();
  });

  it('scores candidates that have no vectors yet and analyses them in the background', async () => {
    const query = await seed(alice);
    const pending = await seed(bob, { kind: 'found', embedState: 'pending' });
    const res = await matchesOf(alice, query.id);
    await app.locals.idle();
    expect(ai.matchCalls[0].candidates[0].text_embedding).toBeNull();
    expect(res.body.meta.stillAnalysing).toBe(1);
    expect((await Report.findById(pending.id)).embedState).toBe('done');
  });
});

describe('AI service failures', () => {
  it.each([
    [new HttpError(503, 'The matching service is unavailable. Please try again shortly.'), 503],
    [new HttpError(502, 'The matching service failed'), 502],
  ])('passes a generic error through (%#)', async (err, status) => {
    const query = await seed(alice);
    await seed(bob, { kind: 'found' });
    ai.failMatch = err;
    const res = await matchesOf(alice, query.id);
    expect(res.status).toBe(status);
    expect(res.body.error).toMatch(/matching service/);
  });
});
