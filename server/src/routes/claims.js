const express = require('express');
const config = require('../config');
const Claim = require('../models/Claim');
const Report = require('../models/Report');
const Venue = require('../models/Venue');
const { OPEN_STATUSES, UNDECIDED_STATUSES, MAX_ADAPTIVE_ROUNDS } = require('../models/Claim');
const { blockIfRestricted } = require('../middleware/restriction');
const { authenticate, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { createClaimSchema, answersSchema } = require('../validators/claim');
const { candidateView } = require('../services/matchView');
const { HttpError } = require('../utils/httpError');

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const STALE_EVALUATION_MS = 3 * 60 * 1000;
const OUTCOMES = ['verified', 'rejected', 'inconclusive', 'needs_more'];

// The only wording a claimant ever gets about a decision. It deliberately says nothing about WHICH
// details matched or failed: that would tell an impostor what to change.
const MESSAGES = {
  answering: 'Answer the questions below.',
  evaluating: 'Checking your answers…',
  verified: "Your answers matched the finder's details. You can now chat with the finder to arrange the handover.",
  recovered: 'This item has been returned to you.',
  inconclusive: 'We could not confirm ownership automatically. An administrator will review your claim.',
  rejected: 'We could not verify that this item is yours.',
  withdrawn: 'You withdrew this claim.',
  closed: 'This item is no longer available.',
};

const fieldError = (path, message) => new HttpError(400, 'Validation failed', [{ path, message }]);

function claimantView(claim, report, venue) {
  const last = claim.rounds.length - 1;
  const adminAsked = claim.status === 'answering' && claim.rounds[last]?.kind === 'admin';
  return {
    id: claim._id.toString(),
    status: claim.status,
    message: adminAsked ? 'An administrator asked for more information. Answer the questions below.' : MESSAGES[claim.status],
    report: report ? candidateView(report, venue) : null,
    rounds: claim.rounds.map((r) => ({ kind: r.kind, questions: [...r.questions], answers: r.answers ? [...r.answers] : null })),
    currentRound: claim.status === 'answering' ? last : null,
    adaptiveRoundsLeft: MAX_ADAPTIVE_ROUNDS - claim.adaptiveRoundsUsed,
    createdAt: claim.createdAt.toISOString(),
  };
}

async function respondWith(res, status, claim) {
  const report = await Report.findById(claim.foundReportId);
  const venue = report ? await Venue.findById(report.venueId) : null;
  res.status(status).json({ claim: claimantView(claim, report, venue) });
}

function createClaimRoutes({ aiClient, createLimiter }) {
  const router = express.Router();
  const userOnly = [authenticate, requireRole('user')];

  function idParam(req, res, next) {
    if (!OBJECT_ID.test(req.params.id)) throw new HttpError(404, 'Claim not found');
    next();
  }

  // Someone else's claim is indistinguishable from one that does not exist.
  async function loadOwnClaim(req) {
    let claim = await Claim.findOne({ _id: req.params.id, claimantId: req.user._id });
    if (!claim) throw new HttpError(404, 'Claim not found');
    // A server that died mid-evaluation must not leave the claim stuck: let the claimant answer again.
    if (claim.status === 'evaluating' && Date.now() - claim.updatedAt.getTime() > STALE_EVALUATION_MS) {
      await revertEvaluation(claim);
      claim = await Claim.findById(claim._id);
    }
    return claim;
  }

  async function revertEvaluation(claim) {
    const i = claim.rounds.length - 1;
    await Claim.updateOne(
      { _id: claim._id, status: 'evaluating' },
      { $set: { status: 'answering' }, $unset: { [`rounds.${i}.answers`]: '', [`rounds.${i}.answeredAt`]: '' } },
    );
  }

  router.post('/', ...userOnly, blockIfRestricted, createLimiter, validateBody(createClaimSchema), async (req, res) => {
    if (!req.user.venueId) throw new HttpError(409, 'Join a venue before making a claim');
    const { foundReportId, lostReportId } = req.body;

    // The claim starts from the caller's own, active lost report...
    const lost = await Report.findOne({ _id: lostReportId, userId: req.user._id, kind: 'lost', status: 'active', venueId: req.user.venueId });
    if (!lost) throw new HttpError(404, 'Your lost report was not found, or is no longer active');
    // ...and targets a report that matching could have shown them. Anything else looks nonexistent.
    const found = await Report.findOne({
      _id: foundReportId,
      kind: 'found',
      status: 'active',
      venueId: req.user.venueId,
      category: lost.category,
      userId: { $ne: req.user._id },
    }).select('+privateDetails');
    if (!found) throw new HttpError(404, 'That item is not available to claim');

    if (await Claim.exists({ claimantId: req.user._id, foundReportId: found._id })) {
      throw new HttpError(409, 'You have already made a claim for this item');
    }
    if ((await Claim.countDocuments({ claimantId: req.user._id, status: { $in: OPEN_STATUSES } })) >= config.maxOpenClaims) {
      throw new HttpError(409, `You can have at most ${config.maxOpenClaims} open claims. Finish or withdraw one first.`);
    }

    const questions = await aiClient.startVerification({ category: found.category, privateDetails: found.privateDetails });
    try {
      const claim = await Claim.create({
        claimantId: req.user._id,
        finderId: found.userId,
        venueId: found.venueId,
        foundReportId: found._id,
        lostReportId: lost._id,
        rounds: [{ kind: 'predefined', questions }],
      });
      await respondWith(res, 201, claim);
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'You have already made a claim for this item');
      throw err;
    }
  });

  router.get('/mine', ...userOnly, async (req, res) => {
    const claims = await Claim.find({ claimantId: req.user._id }).sort({ createdAt: -1, _id: -1 }).limit(100);
    const reports = await Report.find({ _id: { $in: claims.map((c) => c.foundReportId) } });
    const venues = await Venue.find({ _id: { $in: [...new Set(reports.map((r) => r.venueId.toString()))] } });
    const reportById = new Map(reports.map((r) => [r._id.toString(), r]));
    const venueById = new Map(venues.map((v) => [v._id.toString(), v]));
    res.json({
      claims: claims.map((c) => {
        const report = reportById.get(c.foundReportId.toString());
        const { id, status, message, report: card, createdAt } = claimantView(c, report, report && venueById.get(report.venueId.toString()));
        return { id, status, message, report: card, createdAt };
      }),
    });
  });

  router.get('/:id', ...userOnly, idParam, async (req, res) => {
    await respondWith(res, 200, await loadOwnClaim(req));
  });

  router.post('/:id/answers', ...userOnly, idParam, createLimiter, validateBody(answersSchema), async (req, res) => {
    const claim = await loadOwnClaim(req);
    if (claim.status !== 'answering') throw new HttpError(409, 'This claim is not waiting for answers');
    const i = claim.rounds.length - 1;
    const round = claim.rounds[i];
    if (req.body.answers.length !== round.questions.length) throw fieldError('answers', `Answer all ${round.questions.length} questions`);

    const found = await Report.findOne({ _id: claim.foundReportId }).select('+privateDetails');
    if (!found || found.status !== 'active') {
      await Claim.updateOne({ _id: claim._id, status: 'answering' }, { $set: { status: 'closed' } });
      throw new HttpError(409, MESSAGES.closed);
    }

    // An administrator's question is read by the administrator, not by the model: record the answer and
    // put the claim back in the review queue.
    if (round.kind === 'admin') {
      const back = await Claim.findOneAndUpdate(
        { _id: claim._id, claimantId: req.user._id, status: 'answering' },
        { $set: { status: 'inconclusive', [`rounds.${i}.answers`]: req.body.answers, [`rounds.${i}.answeredAt`]: new Date() } },
        { returnDocument: 'after' },
      );
      if (!back) throw new HttpError(409, 'This claim is not waiting for answers');
      return respondWith(res, 200, back);
    }

    // Take the claim for evaluation. Only one request can win, so a double submit cannot run twice.
    const locked = await Claim.findOneAndUpdate(
      { _id: claim._id, claimantId: req.user._id, status: 'answering' },
      { $set: { status: 'evaluating', [`rounds.${i}.answers`]: req.body.answers, [`rounds.${i}.answeredAt`]: new Date() } },
      { returnDocument: 'after' },
    );
    if (!locked) throw new HttpError(409, 'This claim is already being checked');

    let result;
    try {
      result = await aiClient.evaluate({
        category: found.category,
        private_details: found.privateDetails || '',
        rounds: locked.rounds.map((r) => ({ questions: r.questions, answers: r.answers })),
        rounds_left: MAX_ADAPTIVE_ROUNDS - locked.adaptiveRoundsUsed,
      });
      if (!OUTCOMES.includes(result?.outcome)) throw new HttpError(502, 'The matching service failed');
    } catch (err) {
      await revertEvaluation(locked); // nothing was decided: the claimant can submit again
      throw err;
    }

    const record = {
      at: new Date(),
      outcome: result.outcome,
      reason: result.reason,
      facts: (result.facts || []).map((f) => ({ id: f.id, text: f.text, status: f.status, quote: f.quote || undefined })),
      model: result.model,
      promptVersion: result.prompt_version,
    };
    const next = Array.isArray(result.next_questions) ? result.next_questions.filter((q) => typeof q === 'string' && q.trim()).slice(0, 3) : [];
    const update = { $push: { evaluations: record } };

    if (result.outcome === 'needs_more' && next.length > 0 && locked.adaptiveRoundsUsed < MAX_ADAPTIVE_ROUNDS) {
      update.$set = { status: 'answering' };
      update.$inc = { adaptiveRoundsUsed: 1 };
      update.$push.rounds = { kind: 'adaptive', questions: next };
    } else if (result.outcome === 'verified') {
      // The first verified claim takes the item; the guard makes that safe when two finish at once.
      const taken = await Report.updateOne({ _id: found._id, status: 'active' }, { $set: { status: 'claimed' } });
      update.$set = taken.modifiedCount === 1 ? { status: 'verified', verifiedAt: new Date() } : { status: 'closed' };
      if (taken.modifiedCount === 1) {
        await Report.updateOne({ _id: claim.lostReportId, status: 'active' }, { $set: { status: 'claimed' } });
        await Claim.updateMany(
          { foundReportId: found._id, _id: { $ne: claim._id }, status: { $in: UNDECIDED_STATUSES } },
          { $set: { status: 'closed' } },
        );
      }
    } else {
      // rejected, or inconclusive (including "needs more" with nothing left to ask): a person decides.
      update.$set = { status: result.outcome === 'rejected' ? 'rejected' : 'inconclusive' };
    }
    const done = await Claim.findOneAndUpdate({ _id: claim._id, status: 'evaluating' }, update, { returnDocument: 'after' });
    await respondWith(res, 200, done || (await Claim.findById(claim._id)));
  });

  router.delete('/:id', ...userOnly, idParam, async (req, res) => {
    const claim = await loadOwnClaim(req);
    const done = await Claim.findOneAndUpdate({ _id: claim._id, status: 'answering' }, { $set: { status: 'withdrawn' } }, { returnDocument: 'after' });
    if (!done) throw new HttpError(409, 'This claim can no longer be withdrawn');
    await respondWith(res, 200, done);
  });

  return router;
}

module.exports = { createClaimRoutes, MESSAGES };
