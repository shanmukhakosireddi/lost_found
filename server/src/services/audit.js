const AuditLog = require('../models/AuditLog');

// Records one admin action for the admin's own venue. Called right after the action succeeded; if the
// write fails the error propagates (500), so a missing entry is never silent.
async function audit(req, action, targetType, targetId, note) {
  await AuditLog.create({ venueId: req.user.venueId, adminId: req.user._id, action, targetType, targetId, note });
}

module.exports = { audit };
