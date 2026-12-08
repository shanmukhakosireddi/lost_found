const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const SystemAuditLog = require('../src/models/SystemAuditLog');
const { signToken } = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');
const { createFakeStorage } = require('./helpers/images');
const { createFakeAi } = require('./helpers/ai');

const bearer = (user) => `Bearer ${signToken(user)}`;
const oid = () => new mongoose.Types.ObjectId().toString();

let app;
let sys;
let venueA;
let venueB;
let adminA;
let plain;

beforeAll(async () => {
  await connectTestDb();
  await Venue.init();
  await User.init();
});
afterAll(disconnectTestDb);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await clearDb();
  app = createApp({ imageStorage: createFakeStorage(), aiClient: createFakeAi() });
  venueA = await Venue.create({ name: 'Campus A', type: 'college', areas: [{ name: 'Library' }] });
  venueB = await Venue.create({ name: 'Campus B', type: 'event' });
  sys = await User.create({ name: 'Root', email: 'root@x.example', passwordHash: 'x', role: 'system_admin' });
  adminA = await User.create({ name: 'Ada', email: 'ada@x.example', passwordHash: 'x', role: 'admin', venueId: venueA._id });
  plain = await User.create({ name: 'Pat', email: 'pat@x.example', passwordHash: 'x', venueId: venueA._id });
});
afterEach(() => jest.restoreAllMocks());

const as = (user, method, url) => request(app)[method](url).set('Authorization', bearer(user));

describe('access control', () => {
  const routes = [
    ['get', '/api/system/venues'],
    ['post', '/api/system/venues'],
    ['get', '/api/system/admins'],
    ['post', '/api/system/admins'],
    ['get', '/api/system/audit'],
  ];

  it.each(routes)('%s %s: no token is 401', async (method, url) => {
    expect((await request(app)[method](url)).status).toBe(401);
  });

  it.each(routes)('%s %s: venue admins and users are 403', async (method, url) => {
    expect((await as(adminA, method, url).send({})).status).toBe(403);
    expect((await as(plain, method, url).send({})).status).toBe(403);
  });

  it('a system admin cannot use the venue-admin API (it has no venue)', async () => {
    expect((await as(sys, 'get', '/api/admin/overview')).status).toBe(403);
    expect((await as(sys, 'get', '/api/admin/claims')).status).toBe(403);
  });

  it('registration can never create a system admin, whatever the client sends', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'Eve', email: 'eve@x.example', password: 'longenough1', role: 'system_admin' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('user');
  });

  it('login works and reports the role', async () => {
    await User.updateOne({ _id: sys._id }, { passwordHash: await require('bcryptjs').hash('rootpass123', 4) });
    const res = await request(app).post('/api/auth/login').send({ email: 'root@x.example', password: 'rootpass123' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('system_admin');
    expect(res.body.user.venueId).toBeNull();
  });
});

describe('venues', () => {
  it('lists every venue with its active admin count, archived ones included', async () => {
    await as(sys, 'post', `/api/system/venues/${venueB._id}/archive`);
    const res = await as(sys, 'get', '/api/system/venues');
    expect(res.status).toBe(200);
    const a = res.body.venues.find((v) => v.name === 'Campus A');
    const b = res.body.venues.find((v) => v.name === 'Campus B');
    expect(a).toMatchObject({ adminCount: 1, areaCount: 1, archived: false });
    expect(b).toMatchObject({ adminCount: 0, archived: true });
  });

  it('creates a venue, rejects a duplicate name in any letter case, and validates input', async () => {
    const ok = await as(sys, 'post', '/api/system/venues').send({ name: ' Fest 2027 ', type: 'event', description: 'Annual fest', coordinates: { lat: 12.9, lng: 77.5 } });
    expect(ok.status).toBe(201);
    expect(ok.body.venue).toMatchObject({ name: 'Fest 2027', type: 'event', archived: false, adminCount: 0 });
    expect((await as(sys, 'post', '/api/system/venues').send({ name: 'fest 2027', type: 'event' })).status).toBe(409);
    expect((await as(sys, 'post', '/api/system/venues').send({ name: 'X', type: 'mall' })).status).toBe(400);
    expect((await as(sys, 'post', '/api/system/venues').send({ type: 'event' })).status).toBe(400);
  });

  it('edits a venue, can clear its coordinates, and refuses an empty or clashing change', async () => {
    const res = await as(sys, 'patch', `/api/system/venues/${venueA._id}`).send({ name: 'Campus Alpha', coordinates: { lat: 1, lng: 2 } });
    expect(res.status).toBe(200);
    expect(res.body.venue).toMatchObject({ name: 'Campus Alpha', coordinates: { lat: 1, lng: 2 } });
    const cleared = await as(sys, 'patch', `/api/system/venues/${venueA._id}`).send({ coordinates: null });
    expect(cleared.body.venue.coordinates).toBeNull();
    expect((await as(sys, 'patch', `/api/system/venues/${venueA._id}`).send({})).status).toBe(400);
    expect((await as(sys, 'patch', `/api/system/venues/${venueA._id}`).send({ name: 'campus b' })).status).toBe(409);
    expect((await as(sys, 'patch', `/api/system/venues/${oid()}`).send({ name: 'Z' })).status).toBe(404);
    expect((await as(sys, 'patch', '/api/system/venues/not-an-id').send({ name: 'Z' })).status).toBe(404);
  });

  it('archiving hides the venue from the public list and from joining; restoring brings it back; nothing is deleted', async () => {
    expect((await as(sys, 'post', `/api/system/venues/${venueB._id}/archive`)).body.venue.archived).toBe(true);
    const list = await as(plain, 'get', '/api/venues');
    expect(list.body.venues.map((v) => v.name)).toEqual(['Campus A']);
    expect((await as(plain, 'post', `/api/venues/${venueB._id}/join`)).status).toBe(404);
    expect(await Venue.countDocuments()).toBe(2);
    await as(sys, 'post', `/api/system/venues/${venueB._id}/restore`);
    expect((await as(plain, 'get', '/api/venues')).body.venues).toHaveLength(2);
    expect((await as(plain, 'post', `/api/venues/${venueB._id}/join`)).status).toBe(200);
  });
});

describe('admins', () => {
  const body = (over = {}) => ({ name: 'Ben', email: 'Ben@X.example', password: 'temp-pass-1', venueId: venueB._id.toString(), ...over });

  it('creates an admin for a venue; the new admin can sign in and is scoped to that venue', async () => {
    const res = await as(sys, 'post', '/api/system/admins').send(body());
    expect(res.status).toBe(201);
    expect(res.body.admin).toMatchObject({ name: 'Ben', email: 'ben@x.example', venueName: 'Campus B', disabled: false });
    expect(JSON.stringify(res.body)).not.toMatch(/temp-pass-1|passwordHash/);
    const login = await request(app).post('/api/auth/login').send({ email: 'ben@x.example', password: 'temp-pass-1' });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ role: 'admin', venueId: venueB._id.toString() });
    expect((await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${login.body.token}`)).status).toBe(200);
  });

  it('validates the new admin: email taken, weak password, unknown or archived venue', async () => {
    expect((await as(sys, 'post', '/api/system/admins').send(body({ email: 'ADA@x.example' }))).status).toBe(409);
    expect((await as(sys, 'post', '/api/system/admins').send(body({ password: 'short' }))).status).toBe(400);
    expect((await as(sys, 'post', '/api/system/admins').send(body({ email: 'nope' }))).status).toBe(400);
    expect((await as(sys, 'post', '/api/system/admins').send(body({ venueId: oid() }))).status).toBe(400);
    await Venue.updateOne({ _id: venueB._id }, { archived: true });
    expect((await as(sys, 'post', '/api/system/admins').send(body())).status).toBe(400);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
  });

  it('role in the body is ignored: the account is always a venue admin', async () => {
    const res = await as(sys, 'post', '/api/system/admins').send(body({ role: 'system_admin' }));
    expect(res.status).toBe(201);
    expect((await User.findOne({ email: 'ben@x.example' })).role).toBe('admin');
  });

  it('lists admins with their venue, and only admins', async () => {
    const res = await as(sys, 'get', '/api/system/admins');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ email: 'ada@x.example', venueName: 'Campus A' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|pat@x/);
  });

  it('assigns an admin to another venue, and the old token follows the new venue at once', async () => {
    const other = await User.create({ name: 'Bo', email: 'bo@x.example', passwordHash: 'x', role: 'admin', venueId: venueA._id });
    const res = await as(sys, 'post', `/api/system/admins/${adminA._id}/assign`).send({ venueId: venueB._id.toString() });
    expect(res.status).toBe(200);
    expect(res.body.admin.venueName).toBe('Campus B');
    expect((await User.findById(adminA._id)).venueId.toString()).toBe(venueB._id.toString());
    expect((await as(adminA, 'get', '/api/admin/overview')).status).toBe(200);
    expect(other.venueId.toString()).toBe(venueA._id.toString());
  });

  it('warns before leaving a venue without an active admin, and proceeds with confirm', async () => {
    const warn = await as(sys, 'post', `/api/system/admins/${adminA._id}/assign`).send({ venueId: venueB._id.toString() });
    // Ada is alone in A, so this needs a confirm... but only when A would be left empty
    expect(warn.status).toBe(409);
    expect(warn.body.details[0].message).toBe('last_admin');
    expect((await User.findById(adminA._id)).venueId.toString()).toBe(venueA._id.toString());
    const ok = await as(sys, 'post', `/api/system/admins/${adminA._id}/assign`).send({ venueId: venueB._id.toString(), confirm: true });
    expect(ok.status).toBe(200);
  });

  it('assigning to the same venue, or when another admin remains, needs no confirm', async () => {
    expect((await as(sys, 'post', `/api/system/admins/${adminA._id}/assign`).send({ venueId: venueA._id.toString() })).status).toBe(200);
    await User.create({ name: 'Bo', email: 'bo@x.example', passwordHash: 'x', role: 'admin', venueId: venueA._id });
    expect((await as(sys, 'post', `/api/system/admins/${adminA._id}/assign`).send({ venueId: venueB._id.toString() })).status).toBe(200);
  });

  it('refuses unknown admins: a user, a system admin, a bad id', async () => {
    for (const id of [plain._id, sys._id, oid()]) {
      expect((await as(sys, 'post', `/api/system/admins/${id}/assign`).send({ venueId: venueB._id.toString() })).status).toBe(404);
      expect((await as(sys, 'post', `/api/system/admins/${id}/disable`).send({})).status).toBe(404);
      expect((await as(sys, 'post', `/api/system/admins/${id}/password`).send({ password: 'new-password-1' })).status).toBe(404);
    }
    expect((await as(sys, 'post', '/api/system/admins/zzz/disable').send({})).status).toBe(404);
  });

  it('disabling blocks sign-in and the existing token at once; enabling restores them', async () => {
    await User.updateOne({ _id: adminA._id }, { passwordHash: await require('bcryptjs').hash('adapass-123', 4) });
    expect((await as(sys, 'post', `/api/system/admins/${adminA._id}/disable`).send({})).status).toBe(409); // last admin of A
    const res = await as(sys, 'post', `/api/system/admins/${adminA._id}/disable`).send({ confirm: true });
    expect(res.body.admin.disabled).toBe(true);
    expect((await as(adminA, 'get', '/api/admin/overview')).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'ada@x.example', password: 'adapass-123' });
    expect(login.status).toBe(403);
    expect((await request(app).post('/api/auth/login').send({ email: 'ada@x.example', password: 'wrong-pass-1' })).status).toBe(401);
    expect((await as(sys, 'post', `/api/system/admins/${adminA._id}/enable`)).body.admin.disabled).toBe(false);
    expect((await as(adminA, 'get', '/api/admin/overview')).status).toBe(200);
  });

  it('resetting a password changes it and signs the admin out of old tokens', async () => {
    const oldToken = bearer(adminA);
    expect((await as(sys, 'post', `/api/system/admins/${adminA._id}/password`).send({ password: 'short' })).status).toBe(400);
    const res = await as(sys, 'post', `/api/system/admins/${adminA._id}/password`).send({ password: 'brand-new-pass-1' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('brand-new');
    expect((await request(app).get('/api/admin/overview').set('Authorization', oldToken)).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'ada@x.example', password: 'brand-new-pass-1' });
    expect(login.status).toBe(200);
    expect((await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${login.body.token}`)).status).toBe(200);
  });
});

describe('audit', () => {
  it('records each action with the actor and never a password', async () => {
    await as(sys, 'post', '/api/system/venues').send({ name: 'Fest', type: 'event' });
    const created = await as(sys, 'post', '/api/system/admins').send({ name: 'Ben', email: 'ben@x.example', password: 'temp-pass-1', venueId: venueB._id.toString() });
    await as(sys, 'post', `/api/system/admins/${created.body.admin.id}/password`).send({ password: 'another-pass-1' });
    await as(sys, 'post', `/api/system/admins/${created.body.admin.id}/disable`).send({ confirm: true });
    const res = await as(sys, 'get', '/api/system/audit');
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.action)).toEqual(['admin_disabled', 'admin_password_reset', 'admin_created', 'venue_created']);
    expect(res.body.items[0]).toMatchObject({ actor: 'Root', target: 'Ben', targetType: 'user' });
    expect(res.body.items[3]).toMatchObject({ target: 'Fest', targetType: 'venue' });
    expect(JSON.stringify(res.body)).not.toMatch(/temp-pass|another-pass/);
    expect(await SystemAuditLog.countDocuments()).toBe(4);
  });

  it('a failed action leaves no entry', async () => {
    await as(sys, 'post', '/api/system/venues').send({ name: 'Campus A', type: 'event' });
    expect(await SystemAuditLog.countDocuments()).toBe(0);
  });
});
