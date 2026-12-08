const mongoose = require('mongoose');

const { Schema } = mongoose;

const ACTIONS = [
  'venue_created',
  'venue_updated',
  'venue_archived',
  'venue_restored',
  'admin_created',
  'admin_assigned',
  'admin_disabled',
  'admin_enabled',
  'admin_password_reset',
];

// Append-only record of what system admins did. Never contains passwords.
const systemAuditLogSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, required: true },
    action: { type: String, enum: ACTIONS, required: true },
    targetType: { type: String, enum: ['user', 'venue'], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

systemAuditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SystemAuditLog', systemAuditLogSchema);
module.exports.ACTIONS = ACTIONS;
