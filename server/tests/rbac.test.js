const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const User = require('../src/models/User');
const {
  signToken,
  authenticate,
  requireRole,
  requireVenueAccess,
} = require('../src/middleware/auth');
const { connectTestDb, clearDb, disconnectTestDb } = require('./helpers/db');

// Small throwaway app that applies the real middleware, because the real
// admin/venue routes arrive in Phase 2.
function buildApp() {
  const app = express();
  app.get('/admin-only', authenticate, requireRole('admin'), (req, res) => res.json({ ok: true }));
  app.get('/venues/:venueId/data', authenticate, requireRole('admin'), requireVenueAccess(), (req, res) =>
    res.json({ ok: true }),
  );
  app.get('/venues/:venueId/no-role-check', authenticate, requireVenueAccess(), (req, res) =>
    res.json({ ok: true }),
  );
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

const venueA = new mongoose.Types.ObjectId();
const venueB = new mongoose.Types.ObjectId();
const app = buildApp();
let regular;
let adminA;

const as = (user) => `Bearer ${signToken(user)}`;

beforeAll(async () => {
  await connectTestDb();
  await User.init();
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearDb();
  regular = await User.create({ name: 'U', email: 'u@example.com', passwordHash: 'x', role: 'user' });
  adminA = await User.create({ name: 'A', email: 'a@example.com', passwordHash: 'x', role: 'admin', venueId: venueA });
});

describe('requireRole', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/admin-only')).status).toBe(401);
  });

  it('returns 403 for a regular user', async () => {
    const res = await request(app).get('/admin-only').set('Authorization', as(regular));
    expect(res.status).toBe(403);
  });

  it('allows an admin', async () => {
    const res = await request(app).get('/admin-only').set('Authorization', as(adminA));
    expect(res.status).toBe(200);
  });

  it('denies a user who was demoted after the token was issued', async () => {
    const token = as(adminA);
    await User.updateOne({ _id: adminA._id }, { role: 'user' });
    const res = await request(app).get('/admin-only').set('Authorization', token);
    expect(res.status).toBe(403);
  });
});

describe('requireVenueAccess', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get(`/venues/${venueA}/data`)).status).toBe(401);
  });

  it('returns 403 for a regular user, even for the venue id of an admin', async () => {
    const res = await request(app).get(`/venues/${venueA}/data`).set('Authorization', as(regular));
    expect(res.status).toBe(403);
  });

  it('allows an admin on their own venue', async () => {
    const res = await request(app).get(`/venues/${venueA}/data`).set('Authorization', as(adminA));
    expect(res.status).toBe(200);
  });

  it('returns 403 for an admin on another venue', async () => {
    const res = await request(app).get(`/venues/${venueB}/data`).set('Authorization', as(adminA));
    expect(res.status).toBe(403);
  });

  it('returns 403 for a malformed venue id', async () => {
    const res = await request(app).get('/venues/not-an-id/data').set('Authorization', as(adminA));
    expect(res.status).toBe(403);
  });

  it('denies a regular user on its own without requireRole in front', async () => {
    const res = await request(app).get(`/venues/${venueA}/no-role-check`).set('Authorization', as(regular));
    expect(res.status).toBe(403);
  });
});

describe('User model', () => {
  it('refuses to create an admin without a venue', async () => {
    await expect(
      User.create({ name: 'X', email: 'x@example.com', passwordHash: 'x', role: 'admin' }),
    ).rejects.toThrow(/venue/i);
  });
});