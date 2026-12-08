const mongoose = require('mongoose');

const { Schema } = mongoose;

const STATUSES = ['answering', 'evaluating', 'verified', 'inconclusive', 'rejected', 'withdrawn', 'closed'];
const OPEN_STATUSES = ['answering', 'evaluating'];
const MAX_ADAPTIVE_ROUNDS = 3;

const roundSchema = new Schema(
  {
    kind: { type: String, enum: ['predefined', 'adaptive'], required: true },
    questions: { type: [String], required: true },
    answers: { type: [String], default: undefined },
    answeredAt: { type: Date },
  },
  { _id: false },
);

// What the AI service found, kept for the admin review (Phase 6). Contains the finder's private facts,
// so it is never selected unless asked for and never returned to a claimant or finder.
const evaluationSchema = new Schema(
  {
    at: { type: Date, required: true },
    outcome: { type: String, required: true },
    reason: { type: String },
    facts: [{ _id: false, id: String, text: String, status: String, quote: String }],
    model: String,
    promptVersion: String,
  },
  { _id: false },
);

const claimSchema = new Schema(
  {
    claimantId: { type: Schema.Types.ObjectId, required: true },
    finderId: { type: Schema.Types.ObjectId, required: true },
    venueId: { type: Schema.Types.ObjectId, required: true },
    foundReportId: { type: Schema.Types.ObjectId, required: true },
    lostReportId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: STATUSES, default: 'answering', required: true },
    rounds: { type: [roundSchema], default: [] },
    adaptiveRoundsUsed: { type: Number, default: 0, min: 0, max: MAX_ADAPTIVE_ROUNDS },
    evaluations: { type: [evaluationSchema], default: [], select: false },
  },
  { timestamps: true },
);

// One attempt per person per found item, ever: a rejected claimant cannot simply try again.
claimSchema.index({ claimantId: 1, foundReportId: 1 }, { unique: true });
claimSchema.index({ foundReportId: 1, status: 1 });
claimSchema.index({ claimantId: 1, createdAt: -1 });

module.exports = mongoose.model('Claim', claimSchema);
module.exports.STATUSES = STATUSES;
module.exports.OPEN_STATUSES = OPEN_STATUSES;
module.exports.MAX_ADAPTIVE_ROUNDS = MAX_ADAPTIVE_ROUNDS;
