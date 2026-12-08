const express = require('express');
const User = require('../models/User');
const Venue = require('../models/Venue');
const { authenticate, requireRole, requireVenueAccess } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const {
  venuePatchSchema,
  areaCreateSchema,
  areaPatchSchema,
  zoneCreateSchema,
  zonePatchSchema,
} = require('../validators/venue');
const { HttpError } = require('../utils/httpError');
const { audit } = require('../services/audit');

const router = express.Router();

const OBJECT_ID = /^[0-9a-f]{24}$/i;

function idParams(...names) {
  return (req, res, next) => {
    for (const n of names) {
      if (!OBJECT_ID.test(req.params[n])) throw new HttpError(404, 'Not found');
    }
    next();
  };
}

// Every admin route: signed in, role "admin", and the venue in the URL is the admin's own.
const adminGuard = [authenticate, requireRole('admin'), requireVenueAccess()];

async function loadVenue(req) {
  const venue = await Venue.findById(req.params.venueId);
  if (!venue) throw new HttpError(404, 'Venue not found');
  return venue;
}

function findArea(venue, areaId) {
  const area = venue.areas.id(areaId);
  if (!area) throw new HttpError(404, 'Area not found');
  return area;
}

function findZone(area, zoneId) {
  const zone = area.zones.id(zoneId);
  if (!zone) throw new HttpError(404, 'Zone not found');
  return zone;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Names must be unique (case-insensitive) among the active siblings.
function assertNameFree(siblings, name, exceptId) {
  const clash = siblings.some((s) => !s.archived && (!exceptId || !s._id.equals(exceptId)) && sameName(s.name, name));
  if (clash) throw new HttpError(409, `"${name}" already exists here`);
}

function resolveNearby(venue, ids, selfId) {
  const unique = [...new Set(ids)];
  for (const id of unique) {
    if (selfId && selfId.equals(id)) {
      throw new HttpError(400, 'Validation failed', [{ path: 'nearbyAreaIds', message: 'An area cannot be near itself' }]);
    }
    if (!venue.areas.id(id)) {
      throw new HttpError(400, 'Validation failed', [{ path: 'nearbyAreaIds', message: 'Unknown area in this venue' }]);
    }
  }
  return unique;
}

// `null` clears an optional field, anything else sets it.
function applyOptional(doc, key, value) {
  doc.set(key, value === null ? undefined : value);
}

const adminView = (venue) => ({ venue: venue.toPublic({ includeArchived: true }) });

// ---- Any signed-in user -------------------------------------------------

router.get('/', authenticate, async (req, res) => {
  const venues = await Venue.find({ archived: { $ne: true } }, 'name type description').sort({ name: 1 }).collation({ locale: 'en', strength: 2 });
  res.json({
    venues: venues.map((v) => ({ id: v._id.toString(), name: v.name, type: v.type, description: v.description || '' })),
  });
});

router.get('/:venueId', authenticate, idParams('venueId'), async (req, res) => {
  const venue = await loadVenue(req);
  // Archived items are only revealed to the admin who owns this venue.
  const owner = req.user.role === 'admin' && req.user.venueId && req.user.venueId.equals(venue._id);
  res.json({ venue: venue.toPublic({ includeArchived: owner && req.query.includeArchived === 'true' }) });
});

router.post('/:venueId/join', authenticate, requireRole('user'), idParams('venueId'), async (req, res) => {
  if (!(await Venue.exists({ _id: req.params.venueId, archived: { $ne: true } }))) throw new HttpError(404, 'Venue not found');
  const user = await User.findByIdAndUpdate(req.user._id, { venueId: req.params.venueId }, { returnDocument: 'after' });
  res.json({ user: user.toPublic() });
});

// ---- Admin of this venue only --------------------------------------------

router.patch('/:venueId', ...adminGuard, validateBody(venuePatchSchema), async (req, res) => {
  const venue = await loadVenue(req);
  for (const [key, value] of Object.entries(req.body)) {
    if (key === 'coordinates') applyOptional(venue, key, value);
    else venue.set(key, value);
  }
  try {
    await venue.save();
  } catch (err) {
    if (err.code === 11000) throw new HttpError(409, 'A venue with that name already exists');
    throw err;
  }
  await audit(req, 'venue_updated', 'venue', venue._id, `Changed: ${Object.keys(req.body).join(', ')}`);
  res.json(adminView(venue));
});

router.post('/:venueId/areas', ...adminGuard, validateBody(areaCreateSchema), async (req, res) => {
  const venue = await loadVenue(req);
  const { name, coordinates, nearbyAreaIds = [] } = req.body;
  assertNameFree(venue.areas, name);
  venue.areas.push({ name, coordinates: coordinates ?? undefined, nearbyAreaIds: resolveNearby(venue, nearbyAreaIds) });
  await venue.save();
  await audit(req, 'area_added', 'venue', venue._id, `Area: ${name}`);
  res.status(201).json(adminView(venue));
});

router.patch('/:venueId/areas/:areaId', ...adminGuard, idParams('areaId'), validateBody(areaPatchSchema), async (req, res) => {
  const venue = await loadVenue(req);
  const area = findArea(venue, req.params.areaId);
  const { name = area.name, archived = area.archived } = req.body;
  if (!archived) assertNameFree(venue.areas, name, area._id);

  area.name = name;
  area.archived = archived;
  if ('coordinates' in req.body) applyOptional(area, 'coordinates', req.body.coordinates);
  if ('nearbyAreaIds' in req.body) area.nearbyAreaIds = resolveNearby(venue, req.body.nearbyAreaIds, area._id);
  await venue.save();
  await audit(req, 'area_updated', 'venue', venue._id, `Area: ${area.name}`);
  res.json(adminView(venue));
});

// "Delete" archives, so existing reports that point at the area stay valid.
router.delete('/:venueId/areas/:areaId', ...adminGuard, idParams('areaId'), async (req, res) => {
  const venue = await loadVenue(req);
  const area = findArea(venue, req.params.areaId);
  area.archived = true;
  await venue.save();
  await audit(req, 'area_archived', 'venue', venue._id, `Area: ${area.name}`);
  res.json(adminView(venue));
});

router.post('/:venueId/areas/:areaId/zones', ...adminGuard, idParams('areaId'), validateBody(zoneCreateSchema), async (req, res) => {
  const venue = await loadVenue(req);
  const area = findArea(venue, req.params.areaId);
  assertNameFree(area.zones, req.body.name);
  area.zones.push(req.body);
  await venue.save();
  await audit(req, 'zone_added', 'venue', venue._id, `Zone: ${req.body.name} in ${area.name}`);
  res.status(201).json(adminView(venue));
});

router.patch(
  '/:venueId/areas/:areaId/zones/:zoneId',
  ...adminGuard,
  idParams('areaId', 'zoneId'),
  validateBody(zonePatchSchema),
  async (req, res) => {
    const venue = await loadVenue(req);
    const area = findArea(venue, req.params.areaId);
    const zone = findZone(area, req.params.zoneId);
    const { name = zone.name, archived = zone.archived } = req.body;
    if (!archived) assertNameFree(area.zones, name, zone._id);
    zone.set({ ...req.body, name, archived });
    await venue.save();
    await audit(req, 'zone_updated', 'venue', venue._id, `Zone: ${name} in ${area.name}`);
    res.json(adminView(venue));
  },
);

router.delete('/:venueId/areas/:areaId/zones/:zoneId', ...adminGuard, idParams('areaId', 'zoneId'), async (req, res) => {
  const venue = await loadVenue(req);
  const area = findArea(venue, req.params.areaId);
  const zone = findZone(area, req.params.zoneId);
  zone.archived = true;
  await venue.save();
  await audit(req, 'zone_archived', 'venue', venue._id, `Zone: ${zone.name} in ${area.name}`);
  res.json(adminView(venue));
});

module.exports = router;