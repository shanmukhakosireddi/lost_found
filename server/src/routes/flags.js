const express = require('express');
const Flag = require('../models/Flag');
const Report = require('../models/Report');
const { authenticate, requireRole } = require('../middleware/auth');
const { blockIfRestricted } = require('../middleware/restriction');
const { validateBody } = require('../middleware/validate');
const { flagCreateSchema } = require('../validators/admin');
const { HttpError } = require('../utils/httpError');

// A user tells the venue's admins that a report they were shown looks wrong. They get back nothing but
// confirmation: whether anything happens to the report is not their business.
function createFlagRoutes({ createLimiter }) {
  const router = express.Router();

  router.post('/', authenticate, requireRole('user'), blockIfRestricted, createLimiter, validateBody(flagCreateSchema), async (req, res) => {
    if (!req.user.venueId) throw new HttpError(409, 'Join a venue first');
    const { reportId, reason, note } = req.body;
    // Only reports of this venue, never your own. Anything else looks nonexistent.
    const report = await Report.findOne({ _id: reportId, venueId: req.user.venueId, userId: { $ne: req.user._id }, status: 'active' });
    if (!report) throw new HttpError(404, 'That report is not available');
    try {
      await Flag.create({ reportId: report._id, venueId: report.venueId, flaggerId: req.user._id, reason, note: note || undefined });
    } catch (err) {
      if (err.code === 11000) throw new HttpError(409, 'You have already reported this item');
      throw err;
    }
    res.status(201).json({ ok: true });
  });

  return router;
}

module.exports = { createFlagRoutes };
