const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');

const app = createApp();
const valid = { name: 'Asha', email: 'asha@example.com', password: 'correct-horse' };

beforeAll(async () => {
  await connectTestDb();
  await User.init(); // the unique email index must exist before the duplicate-email test runs
});
afterAll(disconnectTestDb);
beforeEach(clearDb);

describe('POST /api/auth/register', () => {
  it('creates a user and returns a token without the password hash', async () => {
    const res = await request(app).post('/api/auth/register').send(valid);
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ email: valid.email, name: 'Asha', role: 'user', venueId: null });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|correct-horse/);
    const stored = await User.findOne({ email: valid.email }).select('+passwordHash');
    expect(stored.passwordHash).not.toBe(valid.password);
  });

  it('normalizes email case and whitespace', async () => {
    const res = await request(app).post('/api/auth/register').send({ ...valid, email: '  ASHA@Example.COM ' });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('asha@example.com');
  });

  it('ignores role and venueId sent by the client', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...valid, role: 'admin', venueId: new mongoose.Types.ObjectId().toString() });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('user');
    expect(res.body.user.venueId).toBeNull();
    const stored = await User.findOne({ email: valid.email });
    expect(stored.role).toBe('user');
    expect(stored.venueId).toBeNull();
  });

  it('rejects a duplicate email with 409', async () => {
    await request(app).post('/api/auth/register').send(valid);
    const res = await request(app).post('/api/auth/register').send({ ...valid, email: 'ASHA@example.com' });
    expect(res.status).toBe(409);
  });

  it.each([
    ['invalid email', { email: 'not-an-email' }],
    ['short password', { password: 'short' }],
    ['password over 72 bytes', { password: 'a'.repeat(73) }],
    ['missing name', { name: '' }],
    ['non-string password', { password: { $ne: null } }],
    ['non-string email', { email: { $gt: '' } }],
  ])('rejects %s with 400', async (_label, override) => {
    const res = await request(app).post('/api/auth/register').send({ ...valid, ...override });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a malformed JSON body with 400', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(res.status).toBe(400);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(() => request(app).post('/api/auth/register').send(valid));

  it('returns a token for correct credentials', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'ASHA@example.com', password: valid.password });
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user.email).toBe(valid.email);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrongPw = await request(app).post('/api/auth/login').send({ email: valid.email, password: 'wrong-password' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' });
    expect(wrongPw.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrongPw.body);
  });

  it('rejects operator-injection payloads with 400', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: { $gt: '' }, password: { $gt: '' } });
    expect(res.status).toBe(400);
  });

  it('rejects missing fields with 400', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/me and token verification', () => {
  let user;
  let token;
  beforeEach(async () => {
    const res = await request(app).post('/api/auth/register').send(valid);
    user = res.body.user;
    token = res.body.token;
  });

  const me = (t) => request(app).get('/api/auth/me').set('Authorization', t);

  it('returns the current user for a valid token', async () => {
    const res = await me(`Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual(user);
  });

  it('rejects a missing Authorization header with 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects a non-Bearer scheme with 401', async () => {
    expect((await me(`Basic ${token}`)).status).toBe(401);
  });

  it('rejects a malformed token with 401', async () => {
    expect((await me('Bearer not.a.jwt')).status).toBe(401);
  });

  it('rejects a token signed with the wrong secret with 401', async () => {
    const forged = jwt.sign({ sub: user.id }, 'some-other-secret-some-other-secret-1234');
    expect((await me(`Bearer ${forged}`)).status).toBe(401);
  });

  it('rejects an expired token with 401', async () => {
    const expired = jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { expiresIn: -10 });
    expect((await me(`Bearer ${expired}`)).status).toBe(401);
  });

  it('rejects an unsigned (alg none) token with 401', async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id })}.`;
    expect((await me(`Bearer ${unsigned}`)).status).toBe(401);
  });

  it('rejects a token whose user no longer exists with 401', async () => {
    await User.deleteOne({ _id: user.id });
    expect((await me(`Bearer ${token}`)).status).toBe(401);
  });

  it('rejects a token with a non-string subject with 401', async () => {
    const odd = jwt.sign({ sub: { $ne: null } }, process.env.JWT_SECRET);
    expect((await me(`Bearer ${odd}`)).status).toBe(401);
  });

  it('reads role from the database, not the token', async () => {
    const lying = jwt.sign({ sub: user.id, role: 'admin' }, process.env.JWT_SECRET);
    const res = await me(`Bearer ${lying}`);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('user');
  });
});

describe('rate limiting', () => {
  it('returns 429 after too many attempts', async () => {
    const limited = createApp({ authRateLimitMax: 3 });
    const attempt = () => request(limited).post('/api/auth/login').send({ email: 'a@example.com', password: 'x' });
    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });
});