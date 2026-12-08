const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../config');
const User = require('../models/User');
const Venue = require('../models/Venue');
const SystemAuditLog = require('../models/SystemAuditLog');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const validators = require('../validators/system');
const { HttpError } = require('../utils/httpError');

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const PAGE_SIZE = 20;

const log = (req, action, targetType, targetId, note) =>
  SystemAuditLog.create({ actorId: req.user._id, action, targetType, targetId, note });

const venueRow = (v, adminCount) => ({
  id: v._id.toString(),
  name: v.name,
  type: v.type,
  description: v.description || '',
  coordinates: v.coordinates ? { lat: v.coordinates.lat, lng: v.coordinates.lng } : null,
  archived: Boolean(v.archived),
  areaCount: v.areas.length,
  adminCount,
});

const adminRow = (u, venueName) => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  venueId: u.venueId ? u.venueId.toString() : null,
  venueName: venueName || null,
  disabled: Boolean(u.disabled),
  createdAt: u.createdAt,
});

const activeAdminCount = (venueId, exceptUserId) =>
  User.countDocuments({ role: 'admin', venueId, disabled: { $ne: true }, ...(exceptUserId ? { _id: { $ne: exceptUserId } } : {}) });

// Taking away a venue's last working admin leaves nobody to review its claims, so it needs an explicit confirm.
async function warnIfLastAdmin(admin, confirm) {
  if (admin.disabled || !admin.venueId || confirm) return;
  if ((await activeAdminCount(admin.venueId, admin._id)) === 0) {
    const err = new HttpError(409, 'This is the last active admin of the venue. Send confirm: true to continue.');
    err.details = [{ path: 'confirm', message: 'last_admin' }];
    throw err;
  }
}

async function findAdmin(id) {
  const user = await User.findOne({ _id: id, role: 'admin' });
  if (!user) throw new HttpError(404, 'Admin not found');
  return user;
}

// Every route here: signed in and role "system_admin", read from the database. System admins manage venues and
// admin accounts only. They have no venue and no route here shows reports, claims, chats or private details.
function createSystemRoutes() {
  const router = express.Router();
  router.use(authenticate, requireRole('system_admin'));
  router.param('id', (req, res, next, id) => {
    if (!OBJECT_ID.test(id)) throw new HttpError(404, 'Not found');
    next();
  });

  // ---- Venues -----------------------------------------------------------------------------
  router.get('/venues', async (req, res) => {
    const [venues, counts] = await Promise.all([
      Venue.find({}).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }),
      User.aggregate([{ $match: { role: 'admin', disabled: { $ne: true } } }, { $group: { _id: '$venueId', n: { $sum: 1 } } }]),
    ]);
    const byVenue = new Map(counts.map((c) => [String(c._id), c.n]));
    res.json({ venues: venues.map((v) => venueRow(v, byVenue.get(v._id.toString()) || 0)) });
  });

  router.post('/venues', validateBody(validators.venueCreateSchema), async (req, res) => {
    let venue;
    try {
      venue = await Venue.create(req.body);
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'A venue with this name already exists');
      throw err;
    }
    await log(req, 'venue_created', 'venue', venue._id, venue.name);
    res.status(201).json({ venue: venueRow(venue, 0) });
  });

  router.patch('/venues/:id', validateBody(validators.venuePatchSchema), async (req, res) => {
    const venue = await Venue.findById(req.params.id);
    if (!venue) throw new HttpError(404, 'Venue not found');
    for (const [key, value] of Object.entries(req.body)) {
      if (key === 'coordinates' && value === null) venue.set('coordinates', undefined);
      else venue.set(key, value);
    }
    try {
      await venue.save();
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'A venue with this name already exists');
      throw err;
    }
    await log(req, 'venue_updated', 'venue', venue._id, Object.keys(req.body).join(', '));
    res.json({ venue: venueRow(venue, await activeAdminCount(venue._id)) });
  });

  for (const [path, archived, action] of [['archive', true, 'venue_archived'], ['restore', false, 'venue_restored']]) {
    router.post(`/venues/:id/${path}`, async (req, res) => {
      const venue = await Venue.findByIdAndUpdate(req.params.id, { archived }, { returnDocument: 'after' });
      if (!venue) throw new HttpError(404, 'Venue not found');
      await log(req, action, 'venue', venue._id, venue.name);
      res.json({ venue: venueRow(venue, await activeAdminCount(venue._id)) });
    });
  }

  // ---- Admins -----------------------------------------------------------------------------
  router.get('/admins', async (req, res) => {
    const parsed = validators.pageQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Validation failed');
    const { page } = parsed.data;
    const filter = { role: 'admin' };
    const [admins, total] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
      User.countDocuments(filter),
    ]);
    const venues = await Venue.find({ _id: { $in: admins.map((a) => a.venueId) } }, 'name');
    const names = new Map(venues.map((v) => [v._id.toString(), v.name]));
    res.json({
      items: admins.map((a) => adminRow(a, names.get(String(a.venueId)))),
      page,
      pageSize: PAGE_SIZE,
      total,
      hasMore: page * PAGE_SIZE < total,
    });
  });

  async function activeVenue(venueId) {
    const venue = await Venue.findById(venueId);
    if (!venue) throw new HttpError(400, 'Validation failed', [{ path: 'venueId', message: 'Unknown venue' }]);
    if (venue.archived) throw new HttpError(400, 'Validation failed', [{ path: 'venueId', message: 'This venue is archived' }]);
    return venue;
  }

  router.post('/admins', validateBody(validators.adminCreateSchema), async (req, res) => {
    const { name, email, password, venueId } = req.body;
    const venue = await activeVenue(venueId);
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    let user;
    try {
      user = await User.create({ name, email, passwordHash, role: 'admin', venueId: venue._id });
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'Email is already registered');
      throw err;
    }
    await log(req, 'admin_created', 'user', user._id, `venue ${venue.name}`);
    res.status(201).json({ admin: adminRow(user, venue.name) });
  });

  router.post('/admins/:id/assign', validateBody(validators.assignSchema), async (req, res) => {
    const admin = await findAdmin(req.params.id);
    const venue = await activeVenue(req.body.venueId);
    if (!admin.venueId || !admin.venueId.equals(venue._id)) await warnIfLastAdmin(admin, req.body.confirm);
    admin.venueId = venue._id;
    await admin.save();
    await log(req, 'admin_assigned', 'user', admin._id, `venue ${venue.name}`);
    res.json({ admin: adminRow(admin, venue.name) });
  });

  async function setDisabled(req, res, disabled) {
    const admin = await findAdmin(req.params.id);
    if (disabled) await warnIfLastAdmin(admin, req.body?.confirm);
    admin.disabled = disabled;
    await admin.save();
    await log(req, disabled ? 'admin_disabled' : 'admin_enabled', 'user', admin._id);
    const venue = await Venue.findById(admin.venueId, 'name');
    res.json({ admin: adminRow(admin, venue?.name) });
  }
  router.post('/admins/:id/disable', validateBody(validators.confirmSchema), (req, res) => setDisabled(req, res, true));
  router.post('/admins/:id/enable', (req, res) => setDisabled(req, res, false));

  router.post('/admins/:id/password', validateBody(validators.passwordSchema), async (req, res) => {
    const admin = await findAdmin(req.params.id);
    admin.passwordHash = await bcrypt.hash(req.body.password, config.bcryptRounds);
    admin.tokenVersion = (admin.tokenVersion || 0) + 1; // signs the admin out everywhere
    await admin.save();
    await log(req, 'admin_password_reset', 'user', admin._id);
    res.json({ ok: true });
  });

  router.get('/audit', async (req, res) => {
    const parsed = validators.pageQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Validation failed');
    const { page } = parsed.data;
    const [rows, total] = await Promise.all([
      SystemAuditLog.find().sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE),
      SystemAuditLog.countDocuments(),
    ]);
    const users = await User.find({ _id: { $in: rows.flatMap((r) => [r.actorId, r.targetType === 'user' ? r.targetId : null]).filter(Boolean) } }, 'name email');
    const venues = await Venue.find({ _id: { $in: rows.filter((r) => r.targetType === 'venue').map((r) => r.targetId) } }, 'name');
    const who = new Map(users.map((u) => [u._id.toString(), u.name]));
    const where = new Map(venues.map((v) => [v._id.toString(), v.name]));
    res.json({
      items: rows.map((r) => ({
        id: r._id.toString(),
        at: r.createdAt,
        action: r.action,
        actor: who.get(String(r.actorId)) || 'Unknown',
        targetType: r.targetType,
        target: (r.targetType === 'user' ? who.get(String(r.targetId)) : where.get(String(r.targetId))) || 'Deleted',
        note: r.note || '',
      })),
      page,
      pageSize: PAGE_SIZE,
      total,
      hasMore: page * PAGE_SIZE < total,
    });
  });

  return router;
}

module.exports = { createSystemRoutes };
