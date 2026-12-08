const express = require('express');
const AuditLog = require('../models/AuditLog');
const Claim = require('../models/Claim');
const Flag = require('../models/Flag');
const Report = require('../models/Report');
const User = require('../models/User');
const Venue = require('../models/Venue');
const { UNDECIDED_STATUSES, MAX_ADMIN_INFO_REQUESTS } = require('../models/Claim');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const validators = require('../validators/admin');
const config = require('../config');
const { audit } = require('../services/audit');
const { completeIfConfirmed, scheduleMessageExpiry } = require('./chat');
const { buildClaimDetail, namesById, reportRow, openFlagCounts } = require('../services/adminView');
const { candidateView } = require('../services/matchView');
const { HttpError } = require('../utils/httpError');

const PAGE_SIZE = 20;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

function parseQuery(schema, req) {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    throw new HttpError(400, 'Validation failed', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return parsed.data;
}

// Verified claims where the handover has not finished after the waiting period.
function stuckFilter() {
  const cutoff = new Date(Date.now() - config.stuckHandoverDays * 24 * 60 * 60 * 1000);
  return { status: 'verified', $or: [{ verifiedAt: { $lt: cutoff } }, { verifiedAt: { $exists: false }, updatedAt: { $lt: cutoff } }] };
}

const paged = (items, page, total) => ({ items, page, pageSize: PAGE_SIZE, total, hasMore: page * PAGE_SIZE < total });
const skipLimit = (q, page) => q.skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE);

// Every route here: signed in, role "admin", and scoped to the admin's OWN venue. The venue is read from
// the database-loaded user, never from the URL or body, so there is no venue id to tamper with. Anything
// that belongs to another venue answers 404, exactly like something that does not exist.
function createAdminRoutes() {
  const router = express.Router();
  router.use(authenticate, requireRole('admin'), (req, res, next) => {
    if (!req.user.venueId) throw new HttpError(403, 'Forbidden');
    req.venueId = req.user.venueId;
    next();
  });

  router.param('id', (req, res, next, id) => {
    if (!OBJECT_ID.test(id)) throw new HttpError(404, 'Not found');
    next();
  });
  router.param('userId', (req, res, next, id) => {
    if (!OBJECT_ID.test(id)) throw new HttpError(404, 'Not found');
    next();
  });

  // ---- Overview -------------------------------------------------------------------------
  router.get('/overview', async (req, res) => {
    const venueId = req.venueId;
    const [reportRows, claimRows, openFlags, restricted, stuckHandovers] = await Promise.all([
      Report.aggregate([{ $match: { venueId } }, { $group: { _id: { kind: '$kind', status: '$status' }, n: { $sum: 1 } } }]),
      Claim.aggregate([{ $match: { venueId } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Flag.countDocuments({ venueId, status: 'open' }),
      User.countDocuments({ role: 'user', 'restrictions.venueId': venueId }),
      Claim.countDocuments({ venueId, ...stuckFilter() }),
    ]);
    const reports = { lost: {}, found: {} };
    for (const status of Report.STATUSES) {
      reports.lost[status] = 0;
      reports.found[status] = 0;
    }
    for (const r of reportRows) reports[r._id.kind][r._id.status] = r.n;
    const claims = Object.fromEntries(Claim.STATUSES.map((s) => [s, 0]));
    for (const r of claimRows) claims[r._id] = r.n;
    res.json({ reports, claims, awaitingReview: claims.inconclusive, openFlags, restrictedUsers: restricted, stuckHandovers });
  });

  // ---- Claims ---------------------------------------------------------------------------
  const QUEUES = {
    review: { filter: { status: 'inconclusive' }, sort: { updatedAt: 1, _id: 1 } }, // oldest first
    awaiting: { filter: { status: 'answering', 'rounds.kind': 'admin' }, sort: { updatedAt: -1, _id: -1 } },
    decided: { filter: { status: { $in: ['verified', 'rejected', 'recovered'] }, 'decision.by': { $exists: true } }, sort: { updatedAt: -1, _id: -1 } },
  };

  router.get('/claims', async (req, res) => {
    const { queue, page } = parseQuery(validators.claimsQuerySchema, req);
    const filter = { venueId: req.venueId, ...QUEUES[queue].filter };
    const [total, claims] = await Promise.all([
      Claim.countDocuments(filter),
      skipLimit(Claim.find(filter).sort(QUEUES[queue].sort).select('+evaluations'), page),
    ]);
    const [reports, venue] = await Promise.all([Report.find({ _id: { $in: claims.map((c) => c.foundReportId) } }), Venue.findById(req.venueId)]);
    const byId = new Map(reports.map((r) => [r._id.toString(), r]));
    const names = await namesById(claims.map((c) => c.claimantId));
    const items = claims.map((c) => {
      const latest = c.evaluations.at(-1);
      const found = byId.get(c.foundReportId.toString());
      return {
        id: c._id.toString(),
        status: c.status,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        claimantName: names.get(c.claimantId.toString()) ?? 'Unknown',
        report: found ? candidateView(found, venue) : null,
        ai: latest ? { outcome: latest.outcome, supported: latest.facts.filter((f) => f.status === 'supported').length, contradicted: latest.facts.filter((f) => f.status === 'contradicted').length, total: latest.facts.length } : null,
      };
    });
    res.json(paged(items, page, total));
  });

  router.get('/claims/:id', async (req, res) => {
    const claim = await buildClaimDetail(req.params.id, req.venueId);
    if (!claim) throw new HttpError(404, 'Claim not found');
    res.json({ claim });
  });

  router.post('/claims/:id/decision', validateBody(validators.decisionSchema), async (req, res) => {
    const { outcome, note } = req.body;
    const claim = await Claim.findOne({ _id: req.params.id, venueId: req.venueId });
    if (!claim) throw new HttpError(404, 'Claim not found');
    if (claim.status !== 'inconclusive') throw new HttpError(409, 'Only claims under review can be decided');
    if (outcome === 'verified') {
      const lost = await Report.findOne({ _id: claim.lostReportId, venueId: req.venueId, status: 'active' });
      if (!lost) throw new HttpError(409, "The claimant's lost report is no longer active");
    }

    // Take the decision. Only one request can move the claim out of "inconclusive", so two admins
    // deciding at once cannot both succeed.
    const decision = { by: req.user._id, at: new Date(), outcome, note };
    const locked = await Claim.findOneAndUpdate(
      { _id: claim._id, venueId: req.venueId, status: 'inconclusive' },
      { $set: { status: outcome, decision, ...(outcome === 'verified' && { verifiedAt: new Date() }) } },
      { returnDocument: 'after' },
    );
    if (!locked) throw new HttpError(409, 'This claim was already decided');

    if (outcome === 'verified') {
      const taken = await Report.updateOne({ _id: claim.foundReportId, venueId: req.venueId, status: 'active' }, { $set: { status: 'claimed' } });
      if (taken.modifiedCount !== 1) {
        await Claim.updateOne({ _id: claim._id, status: 'verified' }, { $set: { status: 'closed' }, $unset: { decision: '' } });
        await audit(req, 'claim_closed_unavailable', 'claim', claim._id, 'Approval attempted but the item was no longer available');
        throw new HttpError(409, 'This item is no longer available');
      }
      await Report.updateOne({ _id: claim.lostReportId, status: 'active' }, { $set: { status: 'claimed' } });
      await Claim.updateMany({ foundReportId: claim.foundReportId, _id: { $ne: claim._id }, status: { $in: UNDECIDED_STATUSES } }, { $set: { status: 'closed' } });
    }
    await audit(req, outcome === 'verified' ? 'claim_approved' : 'claim_rejected', 'claim', claim._id, note);
    res.json({ claim: await buildClaimDetail(claim._id, req.venueId) });
  });

  router.post('/claims/:id/info-request', validateBody(validators.infoRequestSchema), async (req, res) => {
    const { questions } = req.body;
    const claim = await Claim.findOne({ _id: req.params.id, venueId: req.venueId });
    if (!claim) throw new HttpError(404, 'Claim not found');
    if (claim.status !== 'inconclusive') throw new HttpError(409, 'Questions can only be asked about claims under review');
    // The count is part of the filter, so two requests at once cannot exceed the cap.
    const updated = await Claim.findOneAndUpdate(
      { _id: claim._id, venueId: req.venueId, status: 'inconclusive', adminInfoRequests: { $lt: MAX_ADMIN_INFO_REQUESTS } },
      { $set: { status: 'answering' }, $inc: { adminInfoRequests: 1 }, $push: { rounds: { kind: 'admin', questions } } },
      { returnDocument: 'after' },
    );
    if (!updated) throw new HttpError(409, `You can ask for more information at most ${MAX_ADMIN_INFO_REQUESTS} times per claim`);
    await audit(req, 'claim_info_requested', 'claim', claim._id, questions.join(' | '));
    res.json({ claim: await buildClaimDetail(claim._id, req.venueId) });
  });

  // ---- Handovers that did not finish ----------------------------------------------------
  router.get('/handovers', async (req, res) => {
    const { page } = parseQuery(validators.pageQuerySchema, req);
    const filter = { venueId: req.venueId, ...stuckFilter() };
    const [total, claims, venue] = await Promise.all([
      Claim.countDocuments(filter),
      skipLimit(Claim.find(filter).sort({ updatedAt: 1, _id: 1 }), page),
      Venue.findById(req.venueId),
    ]);
    const reports = await Report.find({ _id: { $in: claims.map((c) => c.foundReportId) } });
    const byId = new Map(reports.map((r) => [r._id.toString(), r]));
    const names = await namesById(claims.flatMap((c) => [c.claimantId, c.finderId]));
    const items = claims.map((c) => {
      const since = c.verifiedAt || c.updatedAt;
      const found = byId.get(c.foundReportId.toString());
      return {
        id: c._id.toString(),
        verifiedAt: since.toISOString(),
        daysWaiting: Math.floor((Date.now() - since.getTime()) / (24 * 60 * 60 * 1000)),
        claimantName: names.get(c.claimantId.toString()) ?? 'Unknown',
        finderName: names.get(c.finderId.toString()) ?? 'Unknown',
        claimantConfirmed: Boolean(c.handover?.claimantAt),
        finderConfirmed: Boolean(c.handover?.finderAt),
        report: found ? candidateView(found, venue) : null,
      };
    });
    res.json(paged(items, page, total));
  });

  router.post('/claims/:id/handover', validateBody(validators.handoverActionSchema), async (req, res) => {
    const { action, note } = req.body;
    const claim = await Claim.findOne({ _id: req.params.id, venueId: req.venueId });
    if (!claim) throw new HttpError(404, 'Claim not found');
    if (claim.status !== 'verified') throw new HttpError(409, 'Only a claim waiting for its handover can be changed');
    if (action === 'recovered') {
      // Counts as both people having confirmed. Only one request can win the status change.
      const now = new Date();
      await Claim.updateOne(
        { _id: claim._id, status: 'verified' },
        { $set: { 'handover.finderAt': claim.handover?.finderAt || now, 'handover.claimantAt': claim.handover?.claimantAt || now } },
      );
      const done = await completeIfConfirmed(claim._id);
      if (!done) throw new HttpError(409, 'This handover was already completed');
      req.app.locals.realtime?.emitToClaim(claim._id, 'handover', { from: 'admin', recovered: true });
      await audit(req, 'handover_marked_recovered', 'claim', claim._id, note);
    } else {
      const reopened = await Claim.findOneAndUpdate({ _id: claim._id, venueId: req.venueId, status: 'verified' }, { $set: { status: 'closed' } }, { returnDocument: 'after' });
      if (!reopened) throw new HttpError(409, 'This handover was already completed');
      // The item goes back on the board; the claimant's own lost report becomes active again too.
      await Report.updateMany({ _id: { $in: [claim.foundReportId, claim.lostReportId] }, venueId: req.venueId, status: 'claimed' }, { $set: { status: 'active' } });
      await scheduleMessageExpiry(claim._id);
      req.app.locals.realtime?.emitToClaim(claim._id, 'handover', { from: 'admin', recovered: false, closed: true });
      await audit(req, 'handover_reopened', 'claim', claim._id, note);
    }
    res.json({ claim: await buildClaimDetail(claim._id, req.venueId) });
  });

  // ---- Reports --------------------------------------------------------------------------
  router.get('/reports', async (req, res) => {
    const { kind, status, category, flagged, page } = parseQuery(validators.reportsQuerySchema, req);
    const filter = { venueId: req.venueId, ...(kind && { kind }), ...(status && { status }), ...(category && { category }) };
    if (flagged) {
      const ids = await Flag.distinct('reportId', { venueId: req.venueId, status: 'open' });
      filter._id = { $in: ids };
    }
    const [total, reports, venue] = await Promise.all([
      Report.countDocuments(filter),
      skipLimit(Report.find(filter).sort({ createdAt: -1, _id: -1 }), page),
      Venue.findById(req.venueId),
    ]);
    const [names, flags] = await Promise.all([namesById(reports.map((r) => r.userId)), openFlagCounts(reports.map((r) => r._id))]);
    res.json(paged(reports.map((r) => reportRow(r, venue, names.get(r.userId.toString()), flags.get(r._id.toString()) || 0)), page, total));
  });

  router.get('/reports/:id', async (req, res) => {
    const report = await Report.findOne({ _id: req.params.id, venueId: req.venueId });
    if (!report) throw new HttpError(404, 'Report not found');
    const [venue, names, flags, claimCount] = await Promise.all([
      Venue.findById(req.venueId),
      namesById([report.userId]),
      Flag.find({ reportId: report._id }).sort({ createdAt: -1 }).limit(50),
      Claim.countDocuments({ $or: [{ foundReportId: report._id }, { lostReportId: report._id }], status: { $in: UNDECIDED_STATUSES } }),
    ]);
    const flaggerNames = await namesById(flags.map((f) => f.flaggerId));
    res.json({
      report: reportRow(report, venue, names.get(report.userId.toString()), flags.filter((f) => f.status === 'open').length),
      openClaims: claimCount,
      flags: flags.map((f) => ({
        id: f._id.toString(),
        reason: f.reason,
        note: f.note || '',
        status: f.status,
        by: flaggerNames.get(f.flaggerId.toString()) ?? 'Unknown',
        createdAt: f.createdAt.toISOString(),
      })),
    });
  });

  router.post('/reports/:id/takedown', validateBody(validators.takedownSchema), async (req, res) => {
    const { reason } = req.body;
    const exists = await Report.exists({ _id: req.params.id, venueId: req.venueId });
    if (!exists) throw new HttpError(404, 'Report not found');
    const report = await Report.findOneAndUpdate(
      { _id: req.params.id, venueId: req.venueId, status: 'active' },
      { $set: { status: 'closed', removedByAdmin: true, moderation: { by: req.user._id, at: new Date(), reason } } },
      { returnDocument: 'after' },
    );
    if (!report) throw new HttpError(409, 'Only active reports can be taken down');
    // Claims that depended on the report can no longer go anywhere; flags about it are dealt with.
    await Claim.updateMany({ $or: [{ foundReportId: report._id }, { lostReportId: report._id }], status: { $in: UNDECIDED_STATUSES } }, { $set: { status: 'closed' } });
    await Flag.updateMany(
      { reportId: report._id, status: 'open' },
      { $set: { status: 'actioned', resolvedBy: req.user._id, resolvedAt: new Date(), resolutionNote: 'Report taken down' } },
    );
    await audit(req, 'report_taken_down', 'report', report._id, reason);
    const venue = await Venue.findById(req.venueId);
    const names = await namesById([report.userId]);
    res.json({ report: reportRow(report, venue, names.get(report.userId.toString()), 0) });
  });

  // ---- Flags ----------------------------------------------------------------------------
  router.get('/flags', async (req, res) => {
    const { status, page } = parseQuery(validators.flagsQuerySchema, req);
    const filter = { venueId: req.venueId, status };
    const [total, flags, venue] = await Promise.all([
      Flag.countDocuments(filter),
      skipLimit(Flag.find(filter).sort({ createdAt: 1, _id: 1 }), page),
      Venue.findById(req.venueId),
    ]);
    const reports = await Report.find({ _id: { $in: flags.map((f) => f.reportId) } });
    const byId = new Map(reports.map((r) => [r._id.toString(), r]));
    const names = await namesById([...flags.map((f) => f.flaggerId), ...reports.map((r) => r.userId)]);
    const items = flags.map((f) => {
      const r = byId.get(f.reportId.toString());
      return {
        id: f._id.toString(),
        reason: f.reason,
        note: f.note || '',
        status: f.status,
        by: names.get(f.flaggerId.toString()) ?? 'Unknown',
        createdAt: f.createdAt.toISOString(),
        resolutionNote: f.resolutionNote || '',
        report: r ? reportRow(r, venue, names.get(r.userId.toString())) : null,
      };
    });
    res.json(paged(items, page, total));
  });

  router.post('/flags/:id/resolve', validateBody(validators.resolveFlagSchema), async (req, res) => {
    const { outcome, note } = req.body;
    const exists = await Flag.exists({ _id: req.params.id, venueId: req.venueId });
    if (!exists) throw new HttpError(404, 'Flag not found');
    const flag = await Flag.findOneAndUpdate(
      { _id: req.params.id, venueId: req.venueId, status: 'open' },
      { $set: { status: outcome, resolvedBy: req.user._id, resolvedAt: new Date(), resolutionNote: note || undefined } },
      { returnDocument: 'after' },
    );
    if (!flag) throw new HttpError(409, 'This flag was already resolved');
    await audit(req, outcome === 'dismissed' ? 'flag_dismissed' : 'flag_actioned', 'flag', flag._id, note);
    res.json({ flag: { id: flag._id.toString(), status: flag.status } });
  });

  // ---- Restrictions ---------------------------------------------------------------------
  router.get('/restrictions', async (req, res) => {
    const users = await User.find({ role: 'user', 'restrictions.venueId': req.venueId }).select('name restrictions');
    res.json({
      restrictions: users.map((u) => {
        const r = u.restrictions.find((x) => x.venueId.equals(req.venueId));
        return { userId: u._id.toString(), name: u.name, reason: r.reason || '', at: r.at.toISOString() };
      }),
    });
  });

  router.post('/users/:userId/restriction', validateBody(validators.restrictionSchema), async (req, res) => {
    // Only people currently in this venue, and never another admin.
    const target = await User.findOne({ _id: req.params.userId, role: 'user', venueId: req.venueId });
    if (!target) throw new HttpError(404, 'User not found');
    const done = await User.updateOne(
      { _id: target._id, 'restrictions.venueId': { $ne: req.venueId } },
      { $push: { restrictions: { venueId: req.venueId, reason: req.body.reason, at: new Date(), by: req.user._id } } },
    );
    if (done.modifiedCount !== 1) throw new HttpError(409, 'This user is already restricted');
    await audit(req, 'user_restricted', 'user', target._id, req.body.reason);
    res.status(201).json({ restriction: { userId: target._id.toString(), name: target.name, reason: req.body.reason } });
  });

  router.delete('/users/:userId/restriction', async (req, res) => {
    // The user may have moved to another venue since: lifting only needs the restriction to exist here.
    const done = await User.updateOne({ _id: req.params.userId, role: 'user', 'restrictions.venueId': req.venueId }, { $pull: { restrictions: { venueId: req.venueId } } });
    if (done.modifiedCount !== 1) throw new HttpError(404, 'No restriction found');
    await audit(req, 'restriction_lifted', 'user', req.params.userId);
    res.json({ ok: true });
  });

  // ---- Audit log (read only) ------------------------------------------------------------
  router.get('/audit', async (req, res) => {
    const { page } = parseQuery(validators.pageQuerySchema, req);
    const filter = { venueId: req.venueId };
    const [total, entries] = await Promise.all([
      AuditLog.countDocuments(filter),
      skipLimit(AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }), page),
    ]);
    const names = await namesById(entries.map((e) => e.adminId));
    res.json(
      paged(
        entries.map((e) => ({
          id: e._id.toString(),
          at: e.createdAt.toISOString(),
          admin: names.get(e.adminId.toString()) ?? 'Unknown',
          action: e.action,
          targetType: e.targetType,
          targetId: e.targetId.toString(),
          note: e.note || '',
        })),
        page,
        total,
      ),
    );
  });

  return router;
}

module.exports = { createAdminRoutes };
