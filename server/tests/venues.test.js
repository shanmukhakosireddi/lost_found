const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');

const app = createApp();
const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();

let venueA;
let venueB;
let library;
let libraryGround;
let cafeteria;
let adminA;
let adminB;
let student;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  await clearDb();
  venueA = await Venue.create({
    name: 'Campus A',
    type: 'college',
    areas: [
      { name: 'Library', zones: [{ name: 'Ground Floor', kind: 'floor' }, { name: 'Reading Hall' }] },
      { name: 'Cafeteria' },
    ],
  });
  venueB = await Venue.create({ name: 'Campus B', type: 'event', areas: [{ name: 'Main Hall' }] });
  [library, cafeteria] = venueA.areas;
  libraryGround = library.zones[0];
  adminA = await User.create({ name: 'A', email: 'a@x.com', passwordHash: 'x', role: 'admin', venueId: venueA._id });
  adminB = await User.create({ name: 'B', email: 'b@x.com', passwordHash: 'x', role: 'admin', venueId: venueB._id });
  student = await User.create({ name: 'S', email: 's@x.com', passwordHash: 'x', role: 'user' });
});

const areaNames = (venue) => venue.areas.map((a) => a.name);

describe('reading venues', () => {
  it('requires authentication', async () => {
    expect((await request(app).get('/api/venues')).status).toBe(401);
    expect((await request(app).get(`/api/venues/${venueA.id}`)).status).toBe(401);
  });

  it('lists venues alphabetically without their internal structure', async () => {
    const res = await request(app).get('/api/venues').set('Authorization', bearer(student));
    expect(res.status).toBe(200);
    expect(res.body.venues.map((v) => v.name)).toEqual(['Campus A', 'Campus B']);
    expect(res.body.venues[0]).toEqual({ id: venueA.id, name: 'Campus A', type: 'college', description: '' });
  });

  it('returns the full area and zone structure of a venue', async () => {
    const res = await request(app).get(`/api/venues/${venueA.id}`).set('Authorization', bearer(student));
    expect(res.status).toBe(200);
    expect(areaNames(res.body.venue)).toEqual(['Library', 'Cafeteria']);
    expect(res.body.venue.areas[0].zones.map((z) => z.name)).toEqual(['Ground Floor', 'Reading Hall']);
    expect(res.body.venue.areas[0].zones[0].kind).toBe('floor');
  });

  it('returns 404 for unknown and malformed venue ids', async () => {
    const unknown = await request(app).get(`/api/venues/${oid()}`).set('Authorization', bearer(student));
    const malformed = await request(app).get('/api/venues/nope').set('Authorization', bearer(student));
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(404);
  });
});

describe('joining a venue', () => {
  const join = (id, user) => request(app).post(`/api/venues/${id}/join`).set('Authorization', bearer(user));

  it('lets a user join and switch venues', async () => {
    const first = await join(venueA.id, student);
    expect(first.status).toBe(200);
    expect(first.body.user.venueId).toBe(venueA.id);
    const second = await join(venueB.id, student);
    expect(second.body.user.venueId).toBe(venueB.id);
    expect((await User.findById(student._id)).venueId.toString()).toBe(venueB.id);
  });

  it('requires authentication', async () => {
    expect((await request(app).post(`/api/venues/${venueA.id}/join`)).status).toBe(401);
  });

  it('refuses admins, whose venue is fixed', async () => {
    expect((await join(venueB.id, adminA)).status).toBe(403);
    expect((await User.findById(adminA._id)).venueId.toString()).toBe(venueA.id);
  });

  it('returns 404 for an unknown or malformed venue and leaves the user unchanged', async () => {
    expect((await join(oid(), student)).status).toBe(404);
    expect((await join('nope', student)).status).toBe(404);
    expect((await User.findById(student._id)).venueId).toBeNull();
  });
});

describe('admin endpoints: access control', () => {
  // Every admin endpoint, built for a given venue id.
  const endpoints = [
    ['PATCH venue', (v) => request(app).patch(`/api/venues/${v}`).send({ description: 'x' })],
    ['POST area', (v) => request(app).post(`/api/venues/${v}/areas`).send({ name: 'New' })],
    ['PATCH area', (v) => request(app).patch(`/api/venues/${v}/areas/${library.id}`).send({ name: 'Lib' })],
    ['DELETE area', (v) => request(app).delete(`/api/venues/${v}/areas/${library.id}`)],
    ['POST zone', (v) => request(app).post(`/api/venues/${v}/areas/${library.id}/zones`).send({ name: 'New' })],
    [
      'PATCH zone',
      (v) => request(app).patch(`/api/venues/${v}/areas/${library.id}/zones/${libraryGround.id}`).send({ name: 'G' }),
    ],
    ['DELETE zone', (v) => request(app).delete(`/api/venues/${v}/areas/${library.id}/zones/${libraryGround.id}`)],
  ];

  it.each(endpoints)('%s: 401 without a token', async (_n, call) => {
    expect((await call(venueA.id)).status).toBe(401);
  });

  it.each(endpoints)('%s: 403 for a regular user', async (_n, call) => {
    expect((await call(venueA.id).set('Authorization', bearer(student))).status).toBe(403);
  });

  it.each(endpoints)('%s: 403 for a regular user who joined the venue', async (_n, call) => {
    await User.updateOne({ _id: student._id }, { venueId: venueA._id });
    const joined = await User.findById(student._id);
    expect((await call(venueA.id).set('Authorization', bearer(joined))).status).toBe(403);
  });

  it.each(endpoints)("%s: 403 for another venue's admin", async (_n, call) => {
    expect((await call(venueA.id).set('Authorization', bearer(adminB))).status).toBe(403);
  });

  it.each(endpoints)('%s: 403 for a malformed venue id', async (_n, call) => {
    expect((await call('nope').set('Authorization', bearer(adminA))).status).toBe(403);
  });

  it('changed nothing in venue A after all the denied attempts above', async () => {
    for (const [, call] of endpoints) await call(venueA.id).set('Authorization', bearer(adminB));
    const fresh = await Venue.findById(venueA._id);
    expect(areaNames(fresh)).toEqual(['Library', 'Cafeteria']);
    expect(fresh.areas[0].archived).toBe(false);
  });
});

describe('admin: venue details', () => {
  const patch = (body, id = venueA.id) =>
    request(app).patch(`/api/venues/${id}`).set('Authorization', bearer(adminA)).send(body);

  it('updates name, type, description and coordinates', async () => {
    const res = await patch({ name: 'Campus Alpha', type: 'institution', description: ' Main site ', coordinates: { lat: 10, lng: 20 } });
    expect(res.status).toBe(200);
    expect(res.body.venue).toMatchObject({ name: 'Campus Alpha', type: 'institution', description: 'Main site', coordinates: { lat: 10, lng: 20 } });
  });

  it('clears coordinates with null', async () => {
    await patch({ coordinates: { lat: 10, lng: 20 } });
    const res = await patch({ coordinates: null });
    expect(res.body.venue.coordinates).toBeNull();
  });

  it.each([
    ['empty body', {}],
    ['latitude out of range', { coordinates: { lat: 91, lng: 0 } }],
    ['longitude out of range', { coordinates: { lat: 0, lng: -181 } }],
    ['coordinates as strings', { coordinates: { lat: '10', lng: '20' } }],
    ['invalid type', { type: 'planet' }],
    ['blank name', { name: '   ' }],
    ['name too long', { name: 'x'.repeat(101) }],
  ])('rejects %s with 400', async (_l, body) => {
    expect((await patch(body)).status).toBe(400);
  });

  it('rejects a name already used by another venue, ignoring letter case', async () => {
    expect((await patch({ name: 'campus b' })).status).toBe(409);
  });

  it('ignores fields that are not editable (areas, id, timestamps)', async () => {
    const res = await patch({ description: 'ok', areas: [], _id: oid(), createdAt: '2000-01-01' });
    expect(res.status).toBe(200);
    const fresh = await Venue.findById(venueA._id);
    expect(fresh.areas).toHaveLength(2);
    expect(fresh.createdAt.getFullYear()).toBeGreaterThan(2000);
  });
});

describe('admin: areas', () => {
  const as = (req) => req.set('Authorization', bearer(adminA));
  const add = (body) => as(request(app).post(`/api/venues/${venueA.id}/areas`)).send(body);

  it('creates an area with coordinates and nearby areas', async () => {
    const res = await add({ name: ' Gym ', coordinates: { lat: 1, lng: 2 }, nearbyAreaIds: [cafeteria.id, cafeteria.id] });
    expect(res.status).toBe(201);
    const gym = res.body.venue.areas.find((a) => a.name === 'Gym');
    expect(gym.coordinates).toEqual({ lat: 1, lng: 2 });
    expect(gym.nearbyAreaIds).toEqual([cafeteria.id]);
  });

  it('rejects a duplicate area name regardless of case with 409', async () => {
    expect((await add({ name: 'LIBRARY' })).status).toBe(409);
  });

  it('rejects an unknown nearby area, including one from another venue', async () => {
    expect((await add({ name: 'Gym', nearbyAreaIds: [oid()] })).status).toBe(400);
    expect((await add({ name: 'Gym', nearbyAreaIds: [venueB.areas[0].id] })).status).toBe(400);
    expect(areaNames(await Venue.findById(venueA._id))).toEqual(['Library', 'Cafeteria']);
  });

  it('rejects bad input with 400', async () => {
    expect((await add({})).status).toBe(400);
    expect((await add({ name: '' })).status).toBe(400);
    expect((await add({ name: 'Gym', coordinates: { lat: 200, lng: 0 } })).status).toBe(400);
    expect((await add({ name: 'Gym', nearbyAreaIds: ['nope'] })).status).toBe(400);
  });

  it('enforces the 100 area limit', async () => {
    const full = Array.from({ length: 98 }, (_, i) => ({ name: `Filler ${i}` }));
    await Venue.updateOne({ _id: venueA._id }, { $push: { areas: { $each: full } } });
    expect((await add({ name: 'Number 101' })).status).toBe(400);
  });

  it('renames an area and rejects renaming onto an existing one', async () => {
    const ok = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ name: 'Central Library' });
    expect(ok.status).toBe(200);
    expect(ok.body.venue.areas[0].name).toBe('Central Library');
    const clash = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ name: 'cafeteria' });
    expect(clash.status).toBe(409);
  });

  it('keeps an area name when only other fields change', async () => {
    const res = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ coordinates: { lat: 3, lng: 4 } });
    expect(res.status).toBe(200);
    expect(res.body.venue.areas[0]).toMatchObject({ name: 'Library', coordinates: { lat: 3, lng: 4 } });
  });

  it('rejects an area being near itself', async () => {
    const res = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ nearbyAreaIds: [library.id] });
    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown and malformed area ids', async () => {
    expect((await as(request(app).patch(`/api/venues/${venueA.id}/areas/${oid()}`)).send({ name: 'x' })).status).toBe(404);
    expect((await as(request(app).patch(`/api/venues/${venueA.id}/areas/nope`)).send({ name: 'x' })).status).toBe(404);
    expect((await as(request(app).delete(`/api/venues/${venueA.id}/areas/${oid()}`))).status).toBe(404);
  });

  it("returns 404 for an area that belongs to another venue", async () => {
    const res = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${venueB.areas[0].id}`)).send({ name: 'x' });
    expect(res.status).toBe(404);
  });
});

describe('admin: archiving instead of deleting', () => {
  const as = (req) => req.set('Authorization', bearer(adminA));

  it('archives an area: hidden from users, visible to the owning admin, data kept', async () => {
    const del = await as(request(app).delete(`/api/venues/${venueA.id}/areas/${library.id}`));
    expect(del.status).toBe(200);
    expect(del.body.venue.areas.find((a) => a.id === library.id).archived).toBe(true);

    const asUser = await request(app).get(`/api/venues/${venueA.id}`).set('Authorization', bearer(student));
    expect(areaNames(asUser.body.venue)).toEqual(['Cafeteria']);

    // A user cannot ask for archived items.
    const sneaky = await request(app).get(`/api/venues/${venueA.id}?includeArchived=true`).set('Authorization', bearer(student));
    expect(areaNames(sneaky.body.venue)).toEqual(['Cafeteria']);

    // Neither can an admin of a different venue.
    const otherAdmin = await request(app).get(`/api/venues/${venueA.id}?includeArchived=true`).set('Authorization', bearer(adminB));
    expect(areaNames(otherAdmin.body.venue)).toEqual(['Cafeteria']);

    const owner = await as(request(app).get(`/api/venues/${venueA.id}?includeArchived=true`));
    expect(areaNames(owner.body.venue)).toEqual(['Library', 'Cafeteria']);
    expect((await Venue.findById(venueA._id)).areas.id(library.id).zones).toHaveLength(2);
  });

  it('restores an archived area, unless an active one took its name', async () => {
    await as(request(app).delete(`/api/venues/${venueA.id}/areas/${library.id}`));
    const restored = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ archived: false });
    expect(restored.status).toBe(200);
    expect(restored.body.venue.areas[0].archived).toBe(false);

    await as(request(app).delete(`/api/venues/${venueA.id}/areas/${library.id}`));
    await as(request(app).post(`/api/venues/${venueA.id}/areas`)).send({ name: 'Library' });
    const clash = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${library.id}`)).send({ archived: false });
    expect(clash.status).toBe(409);
  });

  it('lets a new area reuse the name of an archived one', async () => {
    await as(request(app).delete(`/api/venues/${venueA.id}/areas/${library.id}`));
    const res = await as(request(app).post(`/api/venues/${venueA.id}/areas`)).send({ name: 'Library' });
    expect(res.status).toBe(201);
  });
});

describe('admin: zones', () => {
  const as = (req) => req.set('Authorization', bearer(adminA));
  const base = () => `/api/venues/${venueA.id}/areas/${library.id}/zones`;

  it('creates a zone with a default kind and an explicit floor', async () => {
    const zone = await as(request(app).post(base())).send({ name: 'Archive Room' });
    expect(zone.status).toBe(201);
    const floor = await as(request(app).post(base())).send({ name: 'Second Floor', kind: 'floor', description: 'Quiet study' });
    const lib = floor.body.venue.areas[0];
    expect(lib.zones.find((z) => z.name === 'Archive Room').kind).toBe('zone');
    expect(lib.zones.find((z) => z.name === 'Second Floor')).toMatchObject({ kind: 'floor', description: 'Quiet study' });
  });

  it('rejects a duplicate zone name within the area but allows it in another area', async () => {
    expect((await as(request(app).post(base())).send({ name: 'ground floor' })).status).toBe(409);
    const other = await as(request(app).post(`/api/venues/${venueA.id}/areas/${cafeteria.id}/zones`)).send({ name: 'Ground Floor' });
    expect(other.status).toBe(201);
  });

  it('rejects invalid input', async () => {
    expect((await as(request(app).post(base())).send({})).status).toBe(400);
    expect((await as(request(app).post(base())).send({ name: 'X', kind: 'basement' })).status).toBe(400);
    expect((await as(request(app).post(base())).send({ name: 'X', description: 'd'.repeat(301) })).status).toBe(400);
  });

  it('enforces the 50 zone limit', async () => {
    const full = Array.from({ length: 48 }, (_, i) => ({ name: `Z${i}` }));
    await Venue.updateOne({ _id: venueA._id, 'areas._id': library._id }, { $push: { 'areas.$.zones': { $each: full } } });
    expect((await as(request(app).post(base())).send({ name: 'Number 51' })).status).toBe(400);
  });

  it('renames, archives and restores a zone', async () => {
    const url = `${base()}/${libraryGround.id}`;
    const renamed = await as(request(app).patch(url)).send({ name: 'Lobby' });
    expect(renamed.body.venue.areas[0].zones[0].name).toBe('Lobby');
    const archived = await as(request(app).delete(url));
    expect(archived.body.venue.areas[0].zones[0].archived).toBe(true);
    const asUser = await request(app).get(`/api/venues/${venueA.id}`).set('Authorization', bearer(student));
    expect(asUser.body.venue.areas[0].zones.map((z) => z.name)).toEqual(['Reading Hall']);
    const restored = await as(request(app).patch(url)).send({ archived: false });
    expect(restored.body.venue.areas[0].zones[0].archived).toBe(false);
  });

  it('returns 404 for unknown zone, malformed zone, and zone of another area', async () => {
    expect((await as(request(app).patch(`${base()}/${oid()}`)).send({ name: 'x' })).status).toBe(404);
    expect((await as(request(app).delete(`${base()}/nope`))).status).toBe(404);
    const elsewhere = await as(request(app).patch(`/api/venues/${venueA.id}/areas/${cafeteria.id}/zones/${libraryGround.id}`)).send({ name: 'x' });
    expect(elsewhere.status).toBe(404);
  });
});