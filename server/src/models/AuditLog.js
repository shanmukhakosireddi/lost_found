const mongoose = require('mongoose');

const { Schema } = mongoose;

const ACTIONS = [
  'claim_approved',
  'claim_rejected',
  'claim_info_requested',
  'claim_closed_unavailable',
  'handover_marked_recovered',
  'handover_reopened',
  'report_taken_down',
  'flag_dismissed',
  'flag_actioned',
  'user_restricted',
  'restriction_lifted',
  'venue_updated',
  'area_added',
  'area_updated',
  'area_archived',
  'zone_added',
  'zone_updated',
  'zone_archived',
];
const TARGET_TYPES = ['claim', 'report', 'flag', 'user', 'venue'];

// Append-only: nothing in the API updates or deletes these. Notes never contain private item details.
const auditLogSchema = new Schema(
  {
    venueId: { type: Schema.Types.ObjectId, required: true },
    adminId: { type: Schema.Types.ObjectId, required: true },
    action: { type: String, enum: ACTIONS, required: true },
    targetType: { type: String, enum: TARGET_TYPES, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, trim: true, maxlength: 1000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ venueId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
module.exports.ACTIONS = ACTIONS;
