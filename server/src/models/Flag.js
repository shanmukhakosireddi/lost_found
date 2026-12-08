const mongoose = require('mongoose');

const { Schema } = mongoose;

const REASONS = ['not_an_item', 'inappropriate', 'spam_or_fake', 'personal_information', 'other'];
const STATUSES = ['open', 'dismissed', 'actioned'];

const flagSchema = new Schema(
  {
    reportId: { type: Schema.Types.ObjectId, required: true },
    venueId: { type: Schema.Types.ObjectId, required: true },
    flaggerId: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, enum: REASONS, required: true },
    note: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: STATUSES, default: 'open', required: true },
    resolvedBy: { type: Schema.Types.ObjectId },
    resolvedAt: { type: Date },
    resolutionNote: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true },
);

// One flag per person per report: repeating it adds no information and would be a way to spam admins.
flagSchema.index({ reportId: 1, flaggerId: 1 }, { unique: true });
flagSchema.index({ venueId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Flag', flagSchema);
module.exports.REASONS = REASONS;
module.exports.STATUSES = STATUSES;
