const request = require('supertest');
const mongoose = require('mongoose');
const config = require('../src/config');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const Report = require('../src/models/Report');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { jpeg, png, webp, text, svg, createFakeStorage } = require('./helpers/images');
const { createFakeAi } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();

let storage;
let app;
let venueA;
let venueB;
let library;
let readingHall;
let oldWing;
let archivedZone;
let studentA;
let studentB;
let drifter; // a user who has not joined any venue
let adminA;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  await clearDb();
  storage = createFakeStorage();
  app = createApp({ imageStorage: storage, aiClient: createFakeAi() });
  venueA = await Venue.create({
    name: 'Campus A',
    type: 'college',
    areas: [
      { name: 'Library', zones: [{ name: 'Ground Floor', kind: 'floor' }, { name: 'Reading Hall' }, { name: 'Closed Room', archived: true }] },
      { name: 'Old Wing', archived: true },
      { name: 'Cafeteria' },
    ],
  });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Main Hall' }] });
  [library, oldWing] = venueA.areas;
  readingHall = library.zones[1];
  archivedZone = library.zones[2];
  studentA = await User.create({ name: 'A', email: 'a@x.com', passwordHash: 'x', venueId: venueA._id });
  studentB = await User.create({ name: 'B', email: 'b@x.com', passwordHash: 'x', venueId: venueA._id });
  drifter = await User.create({ name: 'D', email: 'd@x.com', passwordHash: 'x' });
  adminA = await User.create({ name: 'Adm', email: 'adm@x.com', passwordHash: 'x', role: 'admin', venueId: venueA._id });
});

// Builds a multipart request: text fields, plus an optional image.
function build(req, user, fields = {}, file) {
  if (user) req.set('Authorization', bearer(user));
  for (const [k, v] of Object.entries(fields)) req.field(k, String(v));
  for (const f of [].concat(file || [])) req.attach('images', f.buffer, { filename: f.name || 'photo.jpg', contentType: f.type || 'image/jpeg' });
  return req;
}
const create = (user, fields, file, a = app) => build(request(a).post('/api/reports'), user, fields, file);
const patch = (user, id, fields, file) => build(request(app).patch(`/api/reports/${id}`), user, fields, file);
const get = (user, id) => request(app).get(`/api/reports/${id}`).set('Authorization', bearer(user));
const withdraw = (user, id) => request(app).delete(`/api/reports/${id}`).set('Authorization', bearer(user));
const mine = (user, query = '') => request(app).get(`/api/reports/mine${query}`).set('Authorization', bearer(user));

const lost = { kind: 'lost', category: 'phone', description: 'Black phone with a cracked corner' };
const found = { kind: 'found', category: 'keys', description: 'Set of three keys' };
const image = (buffer = jpeg()) => ({ buffer });

async function seedReport(user, overrides = {}) {
  return Report.create({
    kind: 'lost',
    userId: user._id,
    venueId: venueA._id,
    category: 'phone',
    description: 'seeded',
    occurredAt: new Date(),
    ...overrides,
  });
}

describe('categories', () => {
  it('requires a token, then lists the categories', async () => {
    expect((await request(app).get('/api/reports/categories')).status).toBe(401);
    const res = await request(app).get('/api/reports/categories').set('Authorization', bearer(studentA));
    expect(res.status).toBe(200);
    expect(res.body.categories).toContainEqual({ id: 'phone', label: 'Phone' });
    expect(res.body.categories).toHaveLength(12);
  });
});

describe('access control', () => {
  const id = () => oid();
  const calls = [
    ['create', () => request(app).post('/api/reports').field('kind', 'lost')],
    ['list', () => request(app).get('/api/reports/mine')],
    ['get', () => request(app).get(`/api/reports/${id()}`)],
    ['patch', () => request(app).patch(`/api/reports/${id()}`).field('description', 'x')],
    ['delete', () => request(app).delete(`/api/reports/${id()}`)],
  ];

  it.each(calls)('%s: 401 without a token', async (_n, call) => {
    expect((await call()).status).toBe(401);
  });

  it.each(calls)('%s: 403 for an admin', async (_n, call) => {
    expect((await call().set('Authorization', bearer(adminA))).status).toBe(403);
  });

  it('refuses a user who has not joined a venue', async () => {
    const res = await create(drifter, lost);
    expect(res.status).toBe(409);
    expect(await Report.countDocuments()).toBe(0);
  });

  it('ignores userId, venueId, status and createdAt sent by the client', async () => {
    const res = await create(studentA, {
      ...lost,
      userId: studentB.id,
      venueId: venueB.id,
      status: 'recovered',
      createdAt: '2001-01-01T00:00:00Z',
    });
    expect(res.status).toBe(201);
    const stored = await Report.findById(res.body.report.id);
    expect(stored.userId.toString()).toBe(studentA.id);
    expect(stored.venueId.toString()).toBe(venueA.id);
    expect(stored.status).toBe('active');
    expect(stored.createdAt.getFullYear()).toBeGreaterThan(2001);
  });
});

describe('creating a report', () => {
  it('creates a lost report with the full owner view', async () => {
    const res = await create(studentA, { ...lost, areaId: library.id, zoneId: readingHall.id, landmark: 'near the window' });
    expect(res.status).toBe(201);
    expect(res.body.report).toMatchObject({
      kind: 'lost',
      category: 'phone',
      description: 'Black phone with a cracked corner',
      imageUrl: null,
      status: 'active',
      venue: { id: venueA.id, name: 'Campus A' },
      location: { areaId: library.id, areaName: 'Library', zoneId: readingHall.id, zoneName: 'Reading Hall', coordinates: null, landmark: 'near the window' },
    });
    expect(new Date(res.body.report.occurredAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('accepts an explicit date and coordinates', async () => {
    const when = new Date(Date.now() - 3600 * 1000).toISOString();
    const res = await create(studentA, { ...lost, occurredAt: when, lat: 17.38, lng: 78.48 });
    expect(res.status).toBe(201);
    expect(res.body.report.occurredAt).toBe(when);
    expect(res.body.report.location.coordinates).toEqual({ lat: 17.38, lng: 78.48 });
  });

  describe('missing-field tolerance', () => {
    it.each([
      ['description only', { description: 'A red water bottle' }, null],
      ['image only', {}, image()],
      ['area only', () => ({ areaId: library.id }), null],
      ['landmark only', { landmark: 'by the main gate' }, null],
      ['coordinates only', { lat: 10, lng: 20 }, null],
    ])('accepts %s', async (_label, extra, file) => {
      const fields = { kind: 'lost', category: 'other', ...(typeof extra === 'function' ? extra() : extra) };
      const res = await create(studentA, fields, file);
      expect(res.status).toBe(201);
    });

    it('rejects a report with no image, description or location', async () => {
      const res = await create(studentA, { kind: 'lost', category: 'phone' });
      expect(res.status).toBe(400);
      expect(res.body.details[0].message).toMatch(/photo, a description or a location/i);
      expect(await Report.countDocuments()).toBe(0);
    });

    it('treats blank fields as missing', async () => {
      const blank = await create(studentA, { kind: 'lost', category: 'phone', description: '   ', areaId: '', landmark: '' });
      expect(blank.status).toBe(400);
      const withImage = await create(studentA, { kind: 'lost', category: 'phone', description: '', areaId: '', lat: '', lng: '' }, image());
      expect(withImage.status).toBe(201);
    });
  });

  describe('validation', () => {
    it.each([
      ['missing kind', { category: 'phone', description: 'x' }],
      ['unknown kind', { kind: 'stolen', category: 'phone', description: 'x' }],
      ['missing category', { kind: 'lost', description: 'x' }],
      ['unknown category', { kind: 'lost', category: 'spaceship', description: 'x' }],
      ['description too long', { ...lost, description: 'x'.repeat(1001) }],
      ['landmark too long', { ...lost, landmark: 'x'.repeat(201) }],
      ['latitude without longitude', { ...lost, lat: 10 }],
      ['latitude out of range', { ...lost, lat: 91, lng: 0 }],
      ['longitude out of range', { ...lost, lat: 0, lng: 181 }],
      ['non-numeric coordinates', { ...lost, lat: 'abc', lng: 'def' }],
      ['date in the future', { ...lost, occurredAt: new Date(Date.now() + 86400000).toISOString() }],
      ['date over a year old', { ...lost, occurredAt: new Date(Date.now() - 400 * 86400000).toISOString() }],
      ['unparseable date', { ...lost, occurredAt: 'yesterday-ish' }],
      ['malformed area id', { ...lost, areaId: 'nope' }],
      ['private details on a lost report', { ...lost, privateDetails: 'serial number 123' }],
    ])('rejects %s with 400', async (_label, fields) => {
      const res = await create(studentA, fields);
      expect(res.status).toBe(400);
      expect(await Report.countDocuments()).toBe(0);
    });

    it('rejects locations that do not belong to the reporter\'s venue', async () => {
      const cases = [
        { areaId: venueB.areas[0].id }, // area of another venue
        { areaId: oid() }, // unknown area
        { areaId: oldWing.id }, // archived area
        { areaId: library.id, zoneId: oid() }, // unknown zone
        { areaId: library.id, zoneId: archivedZone.id }, // archived zone
        { zoneId: readingHall.id }, // zone without area
        { areaId: venueA.areas[2].id, zoneId: readingHall.id }, // zone of a different area
      ];
      for (const extra of cases) {
        const res = await create(studentA, { ...lost, ...extra });
        expect(res.status).toBe(400);
      }
      expect(await Report.countDocuments()).toBe(0);
    });
  });

  describe('private details', () => {
    it('are stored for found reports and returned only in the owner\'s views', async () => {
      const res = await create(studentA, { ...found, privateDetails: 'Blue keyring with a bottle opener' });
      expect(res.status).toBe(201);
      expect(res.body.report.privateDetails).toBe('Blue keyring with a bottle opener');
      expect((await get(studentA, res.body.report.id)).body.report.privateDetails).toBe('Blue keyring with a bottle opener');
      const list = await mine(studentA);
      expect(JSON.stringify(list.body)).not.toContain('bottle opener');
    });

    it('are never loaded by default queries', async () => {
      await create(studentA, { ...found, privateDetails: 'secret mark' });
      const plain = await Report.findOne();
      expect(plain.privateDetails).toBeUndefined();
      const explicit = await Report.findOne().select('+privateDetails');
      expect(explicit.privateDetails).toBe('secret mark');
    });
  });

  describe('images', () => {
    it.each([
      ['JPEG', jpeg()],
      ['PNG', png()],
      ['WebP', webp()],
    ])('accepts a %s and stores it in the venue folder', async (_n, buffer) => {
      const res = await create(studentA, lost, image(buffer));
      expect(res.status).toBe(201);
      expect(storage.uploads).toHaveLength(1);
      expect(storage.uploads[0].folder).toBe(`lost-found/${venueA.id}`);
      expect(res.body.report.imageUrl).toBe(`https://img.test/${storage.uploads[0].publicId}.jpg`);
      expect(res.body.report.imageUrls).toEqual([res.body.report.imageUrl]);
      expect(JSON.stringify(res.body)).not.toContain('publicId');
      expect((await Report.findById(res.body.report.id)).images[0].publicId).toBe(storage.uploads[0].publicId);
    });

    it('stores up to 4 photos in order; the first is imageUrl', async () => {
      const res = await create(studentA, lost, [image(), image(png()), image(webp()), image()]);
      expect(res.status).toBe(201);
      expect(storage.uploads).toHaveLength(4);
      expect(res.body.report.imageUrls).toHaveLength(4);
      expect(res.body.report.imageUrl).toBe(res.body.report.imageUrls[0]);
      expect((await Report.findById(res.body.report.id)).images).toHaveLength(4);
    });

    it('rejects a fifth photo without uploading anything', async () => {
      const res = await create(studentA, lost, [image(), image(), image(), image(), image()]);
      expect(res.status).toBe(400);
      expect(storage.uploads).toHaveLength(0);
      expect(await Report.countDocuments()).toBe(0);
    });

    it('uploads nothing when one of several photos is not an image', async () => {
      const res = await create(studentA, lost, [image(), { buffer: text(), name: 'cat.jpg' }]);
      expect(res.status).toBe(400);
      expect(res.body.details[0].path).toBe('image');
      expect(storage.uploads).toHaveLength(0);
    });

    it('deletes the photos already uploaded when a later upload fails', async () => {
      const original = storage.upload;
      storage.upload = async (buffer, opts) => {
        if (storage.uploads.length >= 1) throw new Error('cloudinary is down');
        return original(buffer, opts);
      };
      const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await create(studentA, lost, [image(), image()]);
      errors.mockRestore();
      expect(res.status).toBe(502);
      expect(storage.destroyed).toEqual([storage.uploads[0].publicId]);
      expect(await Report.countDocuments()).toBe(0);
    });

    it.each([
      ['a text file named .jpg', { buffer: text(), name: 'cat.jpg' }],
      ['an SVG', { buffer: svg(), name: 'x.svg', type: 'image/svg+xml' }],
      ['an SVG claiming to be a PNG', { buffer: svg(), name: 'x.png', type: 'image/png' }],
      ['a tiny file', { buffer: Buffer.from([0xff, 0xd8, 0xff]), name: 'tiny.jpg' }],
    ])('rejects %s without uploading anything', async (_n, file) => {
      const res = await create(studentA, lost, file);
      expect(res.status).toBe(400);
      expect(res.body.details[0].path).toBe('image');
      expect(storage.uploads).toHaveLength(0);
      expect(await Report.countDocuments()).toBe(0);
    });

    it('rejects an image over 4 MB with 413', async () => {
      const big = Buffer.concat([jpeg(), Buffer.alloc(5 * 1024 * 1024)]);
      const res = await create(studentA, lost, image(big));
      expect(res.status).toBe(413);
      expect(storage.uploads).toHaveLength(0);
    });

    it('rejects a wrongly named file field', async () => {
      const wrong = request(app).post('/api/reports').set('Authorization', bearer(studentA)).field('kind', 'lost').field('category', 'phone');
      wrong.attach('photo', jpeg(), 'a.jpg');
      expect((await wrong).status).toBe(400);
      expect(storage.uploads).toHaveLength(0);
    });

    it('does not upload when the other fields are invalid', async () => {
      const res = await create(studentA, { ...lost, areaId: oid() }, image());
      expect(res.status).toBe(400);
      expect(storage.uploads).toHaveLength(0);
    });

    it('returns 502 and saves nothing when the upload fails', async () => {
      storage.failUpload = true;
      const res = await create(studentA, lost, image());
      expect(res.status).toBe(502);
      expect(res.body.error).toMatch(/upload failed/i);
      expect(await Report.countDocuments()).toBe(0);
    });

    it('deletes the uploaded image when saving the report fails', async () => {
      const spy = jest.spyOn(Report, 'create').mockRejectedValueOnce(new Error('db down'));
      const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await create(studentA, lost, image());
      spy.mockRestore();
      errors.mockRestore();
      expect(res.status).toBe(500);
      expect(storage.uploads).toHaveLength(1);
      expect(storage.destroyed).toEqual([storage.uploads[0].publicId]);
    });

    it('answers 503 for photos when image storage is not configured, but still accepts reports without one', async () => {
      const unconfigured = createApp(); // test env has empty Cloudinary settings
      const withPhoto = await create(studentA, lost, image(), unconfigured);
      expect(withPhoto.status).toBe(503);
      const without = await create(studentA, lost, null, unconfigured);
      expect(without.status).toBe(201);
    });
  });

  describe('limits', () => {
    it('caps the number of active reports per user', async () => {
      const original = config.maxActiveReports;
      config.maxActiveReports = 2;
      try {
        expect((await create(studentA, lost)).status).toBe(201);
        expect((await create(studentA, lost)).status).toBe(201);
        expect((await create(studentA, lost)).status).toBe(409);
        // Another user is unaffected, and closing a report frees a slot.
        expect((await create(studentB, lost)).status).toBe(201);
        const [first] = (await mine(studentA)).body.reports;
        await withdraw(studentA, first.id);
        expect((await create(studentA, lost)).status).toBe(201);
      } finally {
        config.maxActiveReports = original;
      }
    });

    it('rate-limits report creation', async () => {
      const limited = createApp({ imageStorage: storage, reportRateLimitMax: 2 });
      const statuses = [];
      for (let i = 0; i < 4; i += 1) statuses.push((await create(studentA, lost, null, limited)).status);
      expect(statuses).toEqual([201, 201, 429, 429]);
    });
  });
});

describe('listing my reports', () => {
  it('returns only my reports, newest first, with resolved location names', async () => {
    const older = await seedReport(studentA, { description: 'older', createdAt: new Date('2026-01-01') });
    const newer = await seedReport(studentA, {
      description: 'newer',
      createdAt: new Date('2026-02-01'),
      location: { areaId: oldWing._id }, // archived areas still resolve for the owner
    });
    await seedReport(studentB, { description: 'someone else' });
    const res = await mine(studentA);
    expect(res.status).toBe(200);
    expect(res.body.reports.map((r) => r.id)).toEqual([newer.id, older.id]);
    expect(res.body.reports[0].location.areaName).toBe('Old Wing');
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 2, hasMore: false });
  });

  it('is empty for a user with no reports', async () => {
    const res = await mine(studentA);
    expect(res.body).toMatchObject({ reports: [], total: 0, hasMore: false });
  });

  it('filters by kind and status', async () => {
    await seedReport(studentA, { kind: 'lost' });
    await seedReport(studentA, { kind: 'found', category: 'keys' });
    await seedReport(studentA, { kind: 'lost', status: 'closed' });
    expect((await mine(studentA, '?kind=found')).body.total).toBe(1);
    expect((await mine(studentA, '?status=closed')).body.total).toBe(1);
    expect((await mine(studentA, '?kind=lost&status=active')).body.total).toBe(1);
  });

  it('paginates 20 per page', async () => {
    await Report.insertMany(
      Array.from({ length: 25 }, (_, i) => ({
        kind: 'lost', userId: studentA._id, venueId: venueA._id, category: 'other', description: `r${i}`, occurredAt: new Date(),
      })),
    );
    const first = await mine(studentA, '?page=1');
    const second = await mine(studentA, '?page=2');
    const third = await mine(studentA, '?page=3');
    expect(first.body.reports).toHaveLength(20);
    expect(first.body.hasMore).toBe(true);
    expect(second.body.reports).toHaveLength(5);
    expect(second.body.hasMore).toBe(false);
    expect(third.body.reports).toHaveLength(0);
    const ids = new Set([...first.body.reports, ...second.body.reports].map((r) => r.id));
    expect(ids.size).toBe(25);
  });

  it.each(['?page=0', '?page=abc', '?kind=stolen', '?status=gone'])('rejects bad query %s', async (q) => {
    expect((await mine(studentA, q)).status).toBe(400);
  });
});

describe('viewing one report', () => {
  it('returns my report', async () => {
    const r = await seedReport(studentA);
    const res = await get(studentA, r.id);
    expect(res.status).toBe(200);
    expect(res.body.report.id).toBe(r.id);
  });

  it("answers 404 for someone else's report, an unknown id and a malformed id", async () => {
    const r = await seedReport(studentB);
    expect((await get(studentA, r.id)).status).toBe(404);
    expect((await get(studentA, oid())).status).toBe(404);
    expect((await get(studentA, 'nope')).status).toBe(404);
  });
});

describe('editing a report', () => {
  it("answers 404 for someone else's report and changes nothing", async () => {
    const r = await seedReport(studentB);
    const res = await patch(studentA, r.id, { description: 'hijacked' });
    expect(res.status).toBe(404);
    expect((await Report.findById(r.id)).description).toBe('seeded');
  });

  it('changes category, description, date, landmark and location', async () => {
    const r = await seedReport(studentA);
    const when = new Date(Date.now() - 7200 * 1000).toISOString();
    const res = await patch(studentA, r.id, {
      category: 'wallet_purse', description: 'Brown wallet', occurredAt: when, landmark: 'bench', areaId: library.id, zoneId: readingHall.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.report).toMatchObject({ category: 'wallet_purse', description: 'Brown wallet', occurredAt: when });
    expect(res.body.report.location).toMatchObject({ areaName: 'Library', zoneName: 'Reading Hall', landmark: 'bench' });
  });

  it('resets the zone when the area changes, and clears both when the area is cleared', async () => {
    const r = await seedReport(studentA, { location: { areaId: library._id, zoneId: readingHall._id } });
    const moved = await patch(studentA, r.id, { areaId: venueA.areas[2].id });
    expect(moved.body.report.location).toMatchObject({ areaName: 'Cafeteria', zoneId: null });
    const back = await patch(studentA, r.id, { areaId: library.id, zoneId: readingHall.id });
    expect(back.body.report.location.zoneName).toBe('Reading Hall');
    const cleared = await patch(studentA, r.id, { areaId: '' });
    expect(cleared.body.report.location).toMatchObject({ areaId: null, zoneId: null });
  });

  it('sets and clears coordinates', async () => {
    const r = await seedReport(studentA);
    const set = await patch(studentA, r.id, { lat: 1.5, lng: 2.5 });
    expect(set.body.report.location.coordinates).toEqual({ lat: 1.5, lng: 2.5 });
    const cleared = await patch(studentA, r.id, { lat: '', lng: '' });
    expect(cleared.body.report.location.coordinates).toBeNull();
    expect((await patch(studentA, r.id, { lat: 1 })).status).toBe(400);
  });

  it('rejects locations outside the report\'s venue', async () => {
    const r = await seedReport(studentA);
    expect((await patch(studentA, r.id, { areaId: venueB.areas[0].id })).status).toBe(400);
    expect((await patch(studentA, r.id, { areaId: oldWing.id })).status).toBe(400);
    expect((await patch(studentA, r.id, { zoneId: readingHall.id })).status).toBe(400);
  });

  it('keeps using the report\'s own venue even after the user switched venues', async () => {
    const r = await seedReport(studentA);
    await User.updateOne({ _id: studentA._id }, { venueId: venueB._id });
    expect((await patch(studentA, r.id, { areaId: library.id })).status).toBe(200);
    expect((await patch(studentA, r.id, { areaId: venueB.areas[0].id })).status).toBe(400);
  });

  it('cannot change kind, owner, venue or status', async () => {
    const r = await seedReport(studentA);
    const res = await patch(studentA, r.id, { description: 'ok', kind: 'found', userId: studentB.id, venueId: venueB.id, status: 'recovered' });
    expect(res.status).toBe(200);
    const stored = await Report.findById(r.id);
    expect(stored).toMatchObject({ kind: 'lost', status: 'active' });
    expect(stored.userId.toString()).toBe(studentA.id);
    expect(stored.venueId.toString()).toBe(venueA.id);
  });

  it('updates private details on found reports only', async () => {
    const f = await seedReport(studentA, { kind: 'found', category: 'keys' });
    const ok = await patch(studentA, f.id, { privateDetails: 'Initials R.K. engraved' });
    expect(ok.body.report.privateDetails).toBe('Initials R.K. engraved');
    const l = await seedReport(studentA);
    expect((await patch(studentA, l.id, { privateDetails: 'x' })).status).toBe(400);
  });

  it('refuses to leave a report with nothing to match on', async () => {
    const r = await seedReport(studentA); // description only
    const res = await patch(studentA, r.id, { description: '' });
    expect(res.status).toBe(400);
    expect((await Report.findById(r.id)).description).toBe('seeded');
    // Fine once a location exists.
    expect((await patch(studentA, r.id, { landmark: 'gate', description: '' })).status).toBe(200);
  });

  it.each([
    ['an empty edit', {}],
    ['an invalid category', { category: 'spaceship' }],
    ['a future date', () => ({ occurredAt: new Date(Date.now() + 86400000).toISOString() })],
    ['an over-long description', { description: 'x'.repeat(1001) }],
  ])('rejects %s', async (_n, fields) => {
    const r = await seedReport(studentA);
    expect((await patch(studentA, r.id, typeof fields === 'function' ? fields() : fields)).status).toBe(400);
  });

  it('refuses to edit a closed report', async () => {
    const r = await seedReport(studentA, { status: 'closed' });
    expect((await patch(studentA, r.id, { description: 'late edit' })).status).toBe(409);
  });

  describe('image changes', () => {
    const withImage = (user, publicId = 'lost-found/old') =>
      seedReport(user, { description: undefined, images: [{ url: 'https://img.test/old.jpg', publicId }] });

    const removing = (...ids) => ({ removeImages: JSON.stringify(ids) });

    it('replaces the image (remove + add) and deletes the old one', async () => {
      const r = await withImage(studentA);
      const res = await patch(studentA, r.id, removing('https://img.test/old.jpg'), image(png()));
      expect(res.status).toBe(200);
      expect(res.body.report.imageUrls).toEqual([`https://img.test/${storage.uploads[0].publicId}.jpg`]);
      expect(storage.destroyed).toEqual(['lost-found/old']);
    });

    it('adds a photo while keeping the existing one', async () => {
      const r = await withImage(studentA);
      const res = await patch(studentA, r.id, {}, image(png()));
      expect(res.status).toBe(200);
      expect(res.body.report.imageUrls).toEqual(['https://img.test/old.jpg', `https://img.test/${storage.uploads[0].publicId}.jpg`]);
      expect(storage.destroyed).toEqual([]);
    });

    it('refuses to go over 4 photos', async () => {
      const r = await seedReport(studentA, {
        images: [1, 2, 3].map((n) => ({ url: `https://img.test/${n}.jpg`, publicId: `lost-found/${n}` })),
      });
      const res = await patch(studentA, r.id, {}, [image(), image()]);
      expect(res.status).toBe(400);
      expect(res.body.details[0].path).toBe('images');
      expect(storage.uploads).toHaveLength(0);
      expect((await Report.findById(r.id)).images).toHaveLength(3);
    });

    it('removes one photo of several and keeps the others', async () => {
      const r = await seedReport(studentA, {
        images: [1, 2].map((n) => ({ url: `https://img.test/${n}.jpg`, publicId: `lost-found/${n}` })),
      });
      const res = await patch(studentA, r.id, removing('https://img.test/1.jpg'));
      expect(res.status).toBe(200);
      expect(res.body.report.imageUrls).toEqual(['https://img.test/2.jpg']);
      expect(storage.destroyed).toEqual(['lost-found/1']);
    });

    it('rejects removing a photo that is not on the report', async () => {
      const r = await withImage(studentA);
      const res = await patch(studentA, r.id, removing('https://img.test/someone-elses.jpg'));
      expect(res.status).toBe(400);
      expect(res.body.details[0].path).toBe('removeImages');
      expect(storage.destroyed).toEqual([]);
    });

    it('still reads and edits a legacy single-photo report', async () => {
      const r = await seedReport(studentA, { image: { url: 'https://img.test/legacy.jpg', publicId: 'lost-found/legacy' } });
      expect((await get(studentA, r.id)).body.report.imageUrls).toEqual(['https://img.test/legacy.jpg']);
      const res = await patch(studentA, r.id, {}, image());
      expect(res.body.report.imageUrls).toHaveLength(2);
      const stored = await Report.findById(r.id);
      expect(stored.images).toHaveLength(2);
      expect(stored.image).toBeUndefined();
    });

    it('adds an image to a report that had none', async () => {
      const r = await seedReport(studentA);
      const res = await patch(studentA, r.id, {}, image());
      expect(res.status).toBe(200);
      expect(res.body.report.imageUrl).toBeTruthy();
      expect(storage.destroyed).toEqual([]);
    });

    it('removes the image when other content remains', async () => {
      const r = await seedReport(studentA, { images: [{ url: 'https://img.test/old.jpg', publicId: 'lost-found/old' }] });
      const res = await patch(studentA, r.id, removing('https://img.test/old.jpg'));
      expect(res.status).toBe(200);
      expect(res.body.report.imageUrl).toBeNull();
      expect(res.body.report.imageUrls).toEqual([]);
      expect(storage.destroyed).toEqual(['lost-found/old']);
    });

    it('refuses to remove the only thing a report has, and deletes nothing', async () => {
      const r = await withImage(studentA);
      const res = await patch(studentA, r.id, removing('https://img.test/old.jpg'));
      expect(res.status).toBe(400);
      expect(storage.destroyed).toEqual([]);
      expect((await Report.findById(r.id)).images[0].publicId).toBe('lost-found/old');
    });

    it('keeps the old image when the new upload fails', async () => {
      const r = await withImage(studentA);
      storage.failUpload = true;
      const res = await patch(studentA, r.id, {}, image());
      expect(res.status).toBe(502);
      expect(storage.destroyed).toEqual([]);
      expect((await Report.findById(r.id)).images[0].publicId).toBe('lost-found/old');
    });

    it('rejects a non-image file without uploading', async () => {
      const r = await withImage(studentA);
      const res = await patch(studentA, r.id, {}, { buffer: text(), name: 'a.jpg' });
      expect(res.status).toBe(400);
      expect(storage.uploads).toHaveLength(0);
    });

    it('still succeeds if deleting the old image fails', async () => {
      const r = await withImage(studentA);
      storage.failDestroy = true;
      const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await patch(studentA, r.id, removing('https://img.test/old.jpg'), image());
      errors.mockRestore();
      expect(res.status).toBe(200);
    });

    it('removes the new image if the save fails', async () => {
      const r = await withImage(studentA);
      const spy = jest.spyOn(Report.prototype, 'save').mockRejectedValueOnce(new Error('db down'));
      const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await patch(studentA, r.id, {}, image());
      spy.mockRestore();
      errors.mockRestore();
      expect(res.status).toBe(500);
      expect(storage.destroyed).toEqual([storage.uploads[0].publicId]);
    });
  });
});

describe('withdrawing a report', () => {
  it('closes it without erasing it, and is idempotent', async () => {
    const r = await seedReport(studentA);
    const first = await withdraw(studentA, r.id);
    expect(first.status).toBe(200);
    expect(first.body.report.status).toBe('closed');
    expect((await withdraw(studentA, r.id)).status).toBe(200);
    expect(await Report.countDocuments({ _id: r._id })).toBe(1);
    expect((await mine(studentA, '?status=closed')).body.total).toBe(1);
  });

  it("answers 404 for someone else's report and leaves it active", async () => {
    const r = await seedReport(studentB);
    expect((await withdraw(studentA, r.id)).status).toBe(404);
    expect((await Report.findById(r.id)).status).toBe('active');
  });

  it('refuses to withdraw a claimed or recovered report', async () => {
    const claimed = await seedReport(studentA, { status: 'claimed' });
    const recovered = await seedReport(studentA, { status: 'recovered' });
    expect((await withdraw(studentA, claimed.id)).status).toBe(409);
    expect((await withdraw(studentA, recovered.id)).status).toBe(409);
  });
});