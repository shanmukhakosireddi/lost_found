const express = require('express');
const { waitUntil } = require('@vercel/functions');
const config = require('../config');
const Report = require('../models/Report');
const Venue = require('../models/Venue');
const { CATEGORIES } = require('../constants/categories');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { uploadImages: parseImages } = require('../middleware/upload');
const { MAX_IMAGES, imagesOf, imageFields } = require('../utils/reportImages');
const { createReportSchema, patchReportSchema, listQuerySchema } = require('../validators/report');
const { detectImageType } = require('../utils/imageType');
const { HttpError } = require('../utils/httpError');
const { embedReport } = require('../services/embedding');
const { matchView } = require('../services/matchView');
const Claim = require('../models/Claim');
const { blockIfRestricted } = require('../middleware/restriction');

const PAGE_SIZE = 20;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const MAX_CANDIDATES = 100; // most recent same-category reports from the opposite side
const MAX_BACKGROUND_EMBEDS = 20; // per matches request, for candidates not analysed yet
const WITH_VECTORS = '+imageEmbedding +textEmbedding';

const fieldError = (path, message) => new HttpError(400, 'Validation failed', [{ path, message }]);

// ---- Serialization: the only shape ever returned to the report's owner ------------------

async function venueMap(reports) {
  const ids = [...new Set(reports.map((r) => r.venueId.toString()))];
  const venues = await Venue.find({ _id: { $in: ids } });
  return new Map(venues.map((v) => [v._id.toString(), v]));
}

function ownerView(report, venues, { includePrivate = false } = {}) {
  const venue = venues.get(report.venueId.toString());
  const area = venue && report.location?.areaId ? venue.areas.id(report.location.areaId) : null;
  const zone = area && report.location?.zoneId ? area.zones.id(report.location.zoneId) : null;
  const coords = report.location?.coordinates;
  const view = {
    id: report._id.toString(),
    kind: report.kind,
    category: report.category,
    description: report.description || '',
    ...imageFields(report),
    occurredAt: report.occurredAt.toISOString(),
    status: report.status,
    removedByAdmin: report.removedByAdmin === true,
    venue: { id: report.venueId.toString(), name: venue ? venue.name : null },
    location: {
      areaId: report.location?.areaId ? report.location.areaId.toString() : null,
      areaName: area ? area.name : null,
      zoneId: report.location?.zoneId ? report.location.zoneId.toString() : null,
      zoneName: zone ? zone.name : null,
      coordinates: coords ? { lat: coords.lat, lng: coords.lng } : null,
      landmark: report.location?.landmark || '',
    },
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
  };
  if (includePrivate && report.kind === 'found') view.privateDetails = report.privateDetails || '';
  return view;
}

async function respondWith(res, status, report, options) {
  res.status(status).json({ report: ownerView(report, await venueMap([report]), options) });
}

// ---- Helpers ------------------------------------------------------------------------------

// Area and zone must exist in this venue and must not be archived.
function assertLocationInVenue(venue, areaId, zoneId) {
  if (zoneId && !areaId) throw fieldError('zoneId', 'Choose an area before a zone');
  if (!areaId) return;
  const area = venue.areas.id(areaId);
  if (!area || area.archived) throw fieldError('areaId', 'Unknown area for this venue');
  if (zoneId) {
    const zone = area.zones.id(zoneId);
    if (!zone || zone.archived) throw fieldError('zoneId', 'Unknown zone for this area');
  }
}

// A report with no image, description or location gives matching nothing to work with.
function assertHasSomethingToMatch({ hasImage, description, areaId, hasCoordinates, landmark }) {
  if (!hasImage && !description && !areaId && !hasCoordinates && !landmark) {
    throw new HttpError(400, 'Validation failed', [
      { path: 'description', message: 'Add a photo, a description or a location' },
    ]);
  }
}

function assertValidImage(file) {
  if (!detectImageType(file.buffer)) throw fieldError('image', 'Image must be a JPEG, PNG or WebP file');
}

function idParam(req, res, next) {
  if (!OBJECT_ID.test(req.params.id)) throw new HttpError(404, 'Report not found');
  next();
}

// Reports of other users are indistinguishable from reports that do not exist.
async function loadOwnReport(req, { withPrivate = false, withVectors = false } = {}) {
  const query = Report.findOne({ _id: req.params.id, userId: req.user._id });
  if (withPrivate) query.select('+privateDetails');
  if (withVectors) query.select('+imageEmbedding +textEmbedding');
  const report = await query;
  if (!report) throw new HttpError(404, 'Report not found');
  return report;
}

// On serverless hosting a function may be frozen as soon as it has answered. waitUntil asks the host to keep it
// running until the background job is done. Anywhere else it does nothing and the job simply continues.
function keepAlive(job) {
  try {
    waitUntil(job.catch(() => {}));
  } catch {
    // not running on Vercel
  }
}

function createReportRoutes({ imageStorage, aiClient, createLimiter, matchLimiter }) {
  const router = express.Router();
  // Embedding runs after the response, so a slow AI service never blocks submitting a report.
  // `router.idle()` lets tests wait for it.
  const inFlight = new Set();
  const embedInBackground = (report) => {
    const job = embedReport(report, aiClient).finally(() => inFlight.delete(job));
    inFlight.add(job);
    keepAlive(job);
  };
  router.idle = () => Promise.allSettled([...inFlight]);
  const userOnly = [authenticate, requireRole('user')];

  const safeDestroy = async (publicId) => {
    try {
      await imageStorage.destroy(publicId);
    } catch (err) {
      console.error('Could not delete image', publicId, err.message);
    }
  };

  // Uploads all files. If one fails, the ones already uploaded are deleted so nothing is orphaned.
  async function uploadImages(files, venueId) {
    const results = await Promise.allSettled(files.map((f) => imageStorage.upload(f.buffer, { folder: `lost-found/${venueId}` })));
    const failed = results.find((r) => r.status === 'rejected');
    if (!failed) return results.map((r) => r.value);
    await Promise.all(results.filter((r) => r.status === 'fulfilled').map((r) => safeDestroy(r.value.publicId)));
    if (failed.reason instanceof HttpError) throw failed.reason;
    console.error('Image upload failed:', failed.reason?.message);
    throw new HttpError(502, 'Image upload failed. Please try again.');
  }

  router.get('/categories', authenticate, (req, res) => {
    res.json({ categories: CATEGORIES });
  });

  router.get('/mine', ...userOnly, async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Validation failed', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const { kind, status, page } = parsed.data;
    const filter = { userId: req.user._id, ...(kind && { kind }), ...(status && { status }) };

    const [total, reports] = await Promise.all([
      Report.countDocuments(filter),
      Report.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
    ]);
    const venues = await venueMap(reports);
    res.json({
      reports: reports.map((r) => ownerView(r, venues)),
      page,
      pageSize: PAGE_SIZE,
      total,
      hasMore: page * PAGE_SIZE < total,
    });
  });

  router.post('/', ...userOnly, blockIfRestricted, createLimiter, parseImages, validateBody(createReportSchema), async (req, res) => {
    const body = req.body;
    if (!req.user.venueId) throw new HttpError(409, 'Join a venue before filing a report');

    const venue = await Venue.findById(req.user.venueId);
    if (!venue) throw new HttpError(409, 'Your venue no longer exists. Choose another venue.');
    if ((await Report.countDocuments({ userId: req.user._id, status: 'active' })) >= config.maxActiveReports) {
      throw new HttpError(409, `You can have at most ${config.maxActiveReports} active reports. Close some first.`);
    }

    assertLocationInVenue(venue, body.areaId, body.zoneId);
    assertHasSomethingToMatch({
      hasImage: req.files.length > 0,
      description: body.description,
      areaId: body.areaId,
      hasCoordinates: body.lat !== undefined,
      landmark: body.landmark,
    });
    req.files.forEach(assertValidImage);

    // Everything is validated before the upload, so a rejected request never creates an image.
    const images = req.files.length ? await uploadImages(req.files, venue.id) : undefined;
    try {
      const report = await Report.create({
        kind: body.kind,
        userId: req.user._id, // from the token, never from the request body
        venueId: venue._id, // the venue the user joined, never from the request body
        category: body.category,
        description: body.description,
        images,
        occurredAt: body.occurredAt ?? new Date(),
        location: {
          areaId: body.areaId,
          zoneId: body.zoneId,
          coordinates: body.lat !== undefined ? { lat: body.lat, lng: body.lng } : undefined,
          landmark: body.landmark,
        },
        privateDetails: body.kind === 'found' ? body.privateDetails : undefined,
      });
      embedInBackground(report);
      await respondWith(res, 201, report, { includePrivate: true });
    } catch (err) {
      if (images) await Promise.all(images.map((i) => safeDestroy(i.publicId)));
      throw err;
    }
  });

  router.get('/:id',...userOnly, idParam, async (req, res) => {
    const report = await loadOwnReport(req, { withPrivate: true });
    await respondWith(res, 200, report, { includePrivate: true });
  });

  router.patch('/:id', ...userOnly, idParam, parseImages, validateBody(patchReportSchema), async (req, res) => {
    const body = req.body;
    const report = await loadOwnReport(req, { withPrivate: true });
    if (report.status !== 'active') throw new HttpError(409, 'Only active reports can be edited');
    if (Object.keys(body).length === 0 && req.files.length === 0) throw new HttpError(400, 'Nothing to change');

    if ('category' in body) report.category = body.category;
    if ('description' in body) report.description = body.description || undefined;
    if ('occurredAt' in body) report.occurredAt = body.occurredAt;
    if ('landmark' in body) report.set('location.landmark', body.landmark || undefined);
    if ('privateDetails' in body) {
      if (report.kind !== 'found') throw fieldError('privateDetails', 'Private details apply to found items only');
      report.privateDetails = body.privateDetails || undefined;
    }

    // Changing the area resets the zone unless a zone is sent too; clearing the area clears both.
    let areaId = report.location?.areaId?.toString();
    let zoneId = report.location?.zoneId?.toString();
    if ('areaId' in body) {
      areaId = body.areaId || undefined;
      if (!areaId || !('zoneId' in body)) zoneId = undefined;
    }
    if ('zoneId' in body) zoneId = body.zoneId || undefined;
    if ('areaId' in body || 'zoneId' in body) {
      const venue = await Venue.findById(report.venueId);
      if (!venue) throw new HttpError(409, 'The venue of this report no longer exists');
      assertLocationInVenue(venue, areaId, zoneId);
      report.set('location.areaId', areaId);
      report.set('location.zoneId', zoneId);
    }
    if ('lat' in body) {
      report.set('location.coordinates', body.lat === '' ? undefined : { lat: body.lat, lng: body.lng });
    }

    // Photos: remove the listed ones (by URL, the only identifier the API exposes), keep the rest in order,
    // append the new uploads.
    const current = imagesOf(report);
    const removeUrls = body.removeImages ?? [];
    if (removeUrls.some((url) => !current.some((i) => i.url === url))) throw fieldError('removeImages', 'Unknown photo');
    const removed = current.filter((i) => removeUrls.includes(i.url));
    const kept = current.filter((i) => !removeUrls.includes(i.url));
    const newFiles = req.files;
    if (kept.length + newFiles.length > MAX_IMAGES) throw fieldError('images', `A report can have at most ${MAX_IMAGES} photos`);
    const imagesChanged = newFiles.length > 0 || removed.length > 0;
    assertHasSomethingToMatch({
      hasImage: kept.length + newFiles.length > 0,
      description: report.description,
      areaId,
      hasCoordinates: Boolean(report.location?.coordinates),
      landmark: report.location?.landmark,
    });
    newFiles.forEach(assertValidImage);

    // Only the first photo is analysed, so the vectors are stale only if that one changed (or the description did).
    const primaryChanged = kept.length === 0 ? newFiles.length > 0 || current.length > 0 : kept[0].publicId !== current[0]?.publicId;
    const contentChanged = (imagesChanged && primaryChanged) || report.isModified('description');
    if (contentChanged) {
      report.contentRev += 1;
      report.embedState = 'pending';
      report.set('imageEmbedding', undefined);
      report.set('textEmbedding', undefined);
    }

    let uploaded = [];
    if (imagesChanged) {
      uploaded = newFiles.length ? await uploadImages(newFiles, report.venueId) : [];
      const all = [...kept, ...uploaded];
      report.images = all.length ? all : undefined;
      report.image = undefined; // a legacy single photo is carried over into `images`
    }

    try {
      await report.save();
    } catch (err) {
      await Promise.all(uploaded.map((i) => safeDestroy(i.publicId)));
      throw err;
    }
    await Promise.all(removed.map((i) => safeDestroy(i.publicId)));
    if (contentChanged) embedInBackground(report);
    await respondWith(res, 200, report, { includePrivate: true });
  });

  // For the finder: how many claims exist on their found item and how far each has got. Never who
  // claimed it and never the answers or what was found to match.
  const FINDER_STATUS = { answering: 'in_progress', evaluating: 'in_progress', verified: 'verified', recovered: 'recovered', inconclusive: 'under_review', rejected: 'rejected', withdrawn: 'withdrawn', closed: 'closed' };
  router.get('/:id/claims', ...userOnly, idParam, async (req, res) => {
    const report = await loadOwnReport(req);
    if (report.kind !== 'found') throw new HttpError(404, 'Report not found');
    const claims = await Claim.find({ foundReportId: report._id }).sort({ createdAt: -1 }).limit(50);
    res.json({ claims: claims.map((c) => ({ id: c._id.toString(), status: FINDER_STATUS[c.status], createdAt: c.createdAt.toISOString() })) });
  });

  // Ranked possible matches for one of the caller's own active reports.
  router.get('/:id/matches', ...userOnly, idParam, matchLimiter, async (req, res) => {
    let report = await loadOwnReport(req, { withVectors: true });
    if (report.status !== 'active') throw new HttpError(409, 'Matches are only available for active reports');

    // Vectors are normally ready by now. If not (still running, or the AI service was down), try once more.
    if (report.embedState !== 'done') {
      await embedReport(report, aiClient);
      report = await loadOwnReport(req, { withVectors: true });
    }

    const venue = await Venue.findById(report.venueId);
    if (!venue) throw new HttpError(409, 'The venue of this report no longer exists');

    const candidates = await Report.find({
      venueId: report.venueId, // same venue only
      kind: report.kind === 'lost' ? 'found' : 'lost',
      status: 'active',
      category: report.category,
      userId: { $ne: req.user._id }, // never your own reports
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_CANDIDATES)
      .select(WITH_VECTORS);

    // Candidates that have no vectors yet are still scored (location and time); analyse them for next time.
    const unanalysed = candidates.filter((c) => c.embedState !== 'done');
    unanalysed.slice(0, MAX_BACKGROUND_EMBEDS).forEach(embedInBackground);

    const toAi = (r) => ({
      id: r._id.toString(),
      kind: r.kind,
      occurred_at: r.occurredAt.toISOString(),
      location: {
        area_id: r.location?.areaId?.toString() ?? null,
        zone_id: r.location?.zoneId?.toString() ?? null,
        coordinates: r.location?.coordinates ? { lat: r.location.coordinates.lat, lng: r.location.coordinates.lng } : null,
      },
      image_embedding: r.imageEmbedding?.length ? Array.from(r.imageEmbedding) : null,
      text_embedding: r.textEmbedding?.length ? Array.from(r.textEmbedding) : null,
    });
    const nearbyAreas = Object.fromEntries(
      venue.areas.filter((a) => !a.archived).map((a) => [a._id.toString(), a.nearbyAreaIds.map(String)]),
    );

    const result = candidates.length
      ? await aiClient.match({ query: toAi(report), candidates: candidates.map(toAi), nearby_areas: nearbyAreas })
      : { matches: [], calibration: {} };

    const byId = new Map(candidates.map((c) => [c._id.toString(), c]));
    res.json({
      matches: result.matches.filter((m) => byId.has(m.id)).map((m) => matchView(m, byId.get(m.id), venue)),
      meta: {
        considered: candidates.length,
        kind: report.kind,
        stillAnalysing: unanalysed.length,
        yourReportAnalysed: report.embedState === 'done',
        calibration: result.calibration,
      },
    });
  });

  // "Delete" withdraws the report. Claims (Phase 5) will need the history, so nothing is erased.
  router.delete('/:id', ...userOnly, idParam, async (req, res) => {
    const report = await loadOwnReport(req, { withPrivate: true });
    if (report.status === 'active') {
      report.status = 'closed';
      await report.save();
    } else if (report.status !== 'closed') {
      throw new HttpError(409, 'This report can no longer be withdrawn');
    }
    await respondWith(res, 200, report, { includePrivate: true });
  });

  return router;
}

module.exports = { createReportRoutes };