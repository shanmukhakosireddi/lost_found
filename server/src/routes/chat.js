const express = require('express');
const { rateLimit } = require('express-rate-limit');
const config = require('../config');
const Claim = require('../models/Claim');
const Message = require('../models/Message');
const Report = require('../models/Report');
const User = require('../models/User');
const Venue = require('../models/Venue');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { messageSchema, pageQuerySchema } = require('../validators/chat');
const { candidateView } = require('../services/matchView');
const { HttpError } = require('../utils/httpError');

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
// Chat history can be read while the claim is verified, and after the item was recovered (until it expires).
const READABLE = ['verified', 'recovered'];

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'Someone';

// Called whenever a claim is finished (recovered or reopened): its messages will be deleted after the
// retention period, so private conversations do not pile up.
async function scheduleMessageExpiry(claimId) {
  await Message.updateMany({ claimId }, { $set: { expiresAt: new Date(Date.now() + config.messageRetentionDays * DAY_MS) } });
}

// Moves both reports and the claim to "recovered" once both people have confirmed. Safe to call from two
// requests at once: only one of them wins the status change.
async function completeIfConfirmed(claimId) {
  const done = await Claim.findOneAndUpdate(
    { _id: claimId, status: 'verified', 'handover.finderAt': { $exists: true }, 'handover.claimantAt': { $exists: true } },
    { $set: { status: 'recovered', recoveredAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!done) return null;
  await Report.updateMany({ _id: { $in: [done.foundReportId, done.lostReportId] }, status: 'claimed' }, { $set: { status: 'recovered' } });
  await scheduleMessageExpiry(done._id);
  return done;
}

function createChatRoutes({ rateLimitMax = config.chatRateLimitMax } = {}) {
  const router = express.Router();
  const userOnly = [authenticate, requireRole('user')];

  // Messages are limited per person, not per address: a shared campus network must not lock everyone out.
  const sendLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: rateLimitMax,
    keyGenerator: (req) => req.user._id.toString(),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'You are sending messages too quickly. Please wait a moment.' },
  });

  function idParam(req, res, next) {
    if (!OBJECT_ID.test(req.params.id)) throw new HttpError(404, 'Not found');
    next();
  }

  // Only the claimant or the finder of the claim; anyone else sees "not found".
  async function loadParticipantClaim(req, statuses) {
    const claim = await Claim.findOne({ _id: req.params.id, $or: [{ claimantId: req.user._id }, { finderId: req.user._id }] });
    if (!claim || !statuses.includes(claim.status)) throw new HttpError(404, 'Not found');
    const role = claim.claimantId.equals(req.user._id) ? 'claimant' : 'finder';
    return { claim, role };
  }

  const toMessage = (m) => ({ id: m._id.toString(), from: m.from, text: m.text, createdAt: m.createdAt.toISOString() });

  // How many messages from the other person each of my chats has that I have not opened yet.
  router.get('/unread', ...userOnly, async (req, res) => {
    const claims = await Claim.find({ status: 'verified', $or: [{ claimantId: req.user._id }, { finderId: req.user._id }] }).limit(100);
    const unread = {};
    await Promise.all(
      claims.map(async (c) => {
        const role = c.claimantId.equals(req.user._id) ? 'claimant' : 'finder';
        const seen = c.lastRead?.[`${role}At`];
        const other = role === 'claimant' ? 'finder' : 'claimant';
        const n = await Message.countDocuments({ claimId: c._id, from: other, ...(seen && { createdAt: { $gt: seen } }) });
        if (n > 0) unread[c._id.toString()] = n;
      }),
    );
    res.json({ unread });
  });

  router.get('/:id/chat', ...userOnly, idParam, async (req, res) => {
    const { claim, role } = await loadParticipantClaim(req, READABLE);
    const otherId = role === 'claimant' ? claim.finderId : claim.claimantId;
    const [other, found, messages] = await Promise.all([
      User.findById(otherId).select('name'),
      Report.findById(claim.foundReportId),
      Message.find({ claimId: claim._id }).sort({ _id: -1 }).limit(51),
    ]);
    const venue = found ? await Venue.findById(found.venueId) : null;
    const hasMore = messages.length > 50;
    const page = messages.slice(0, 50).reverse();
    await Claim.updateOne({ _id: claim._id }, { $set: { [`lastRead.${role}At`]: new Date() } });
    res.json({
      chat: {
        claimId: claim._id.toString(),
        status: claim.status,
        role,
        otherName: firstName(other?.name),
        item: found ? candidateView(found, venue) : null,
        handover: { mine: Boolean(claim.handover?.[`${role}At`]), theirs: Boolean(claim.handover?.[`${role === 'claimant' ? 'finder' : 'claimant'}At`]) },
        canSend: claim.status === 'verified',
        messages: page.map(toMessage),
        hasMore,
      },
    });
  });

  router.get('/:id/messages', ...userOnly, idParam, async (req, res) => {
    const parsed = pageQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Validation failed', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const { claim } = await loadParticipantClaim(req, READABLE);
    const { before, limit } = parsed.data;
    const rows = await Message.find({ claimId: claim._id, ...(before && { _id: { $lt: before } }) })
      .sort({ _id: -1 })
      .limit(limit + 1);
    res.json({ messages: rows.slice(0, limit).reverse().map(toMessage), hasMore: rows.length > limit });
  });

  router.post('/:id/messages', ...userOnly, idParam, sendLimiter, validateBody(messageSchema), async (req, res) => {
    const { claim, role } = await loadParticipantClaim(req, READABLE);
    if (claim.status !== 'verified') throw new HttpError(409, 'This chat is closed');
    const message = await Message.create({ claimId: claim._id, from: role, text: req.body.text });
    // Sending counts as having read everything so far.
    await Claim.updateOne({ _id: claim._id }, { $set: { [`lastRead.${role}At`]: new Date() } });
    const payload = toMessage(message);
    req.app.locals.realtime?.emitToClaim(claim._id, 'message', payload);
    res.status(201).json({ message: payload });
  });

  router.post('/:id/read', ...userOnly, idParam, async (req, res) => {
    const { claim, role } = await loadParticipantClaim(req, READABLE);
    await Claim.updateOne({ _id: claim._id }, { $set: { [`lastRead.${role}At`]: new Date() } });
    res.json({ ok: true });
  });

  // Each person confirms their own side. Confirming twice changes nothing.
  router.post('/:id/handover', ...userOnly, idParam, async (req, res) => {
    const { claim, role } = await loadParticipantClaim(req, ['verified', 'recovered']);
    const field = `handover.${role}At`;
    if (claim.status === 'verified') {
      await Claim.updateOne({ _id: claim._id, status: 'verified', [field]: { $exists: false } }, { $set: { [field]: new Date() } });
    }
    const completed = await completeIfConfirmed(claim._id);
    const fresh = await Claim.findById(claim._id);
    const state = {
      status: fresh.status,
      handover: {
        mine: Boolean(fresh.handover?.[`${role}At`]),
        theirs: Boolean(fresh.handover?.[`${role === 'claimant' ? 'finder' : 'claimant'}At`]),
      },
    };
    req.app.locals.realtime?.emitToClaim(claim._id, 'handover', { from: role, recovered: fresh.status === 'recovered' });
    res.json({ handover: state.handover, status: state.status, justRecovered: Boolean(completed) });
  });

  return router;
}

module.exports = { createChatRoutes, completeIfConfirmed, scheduleMessageExpiry };
