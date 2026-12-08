const mongoose = require('mongoose');

const { Schema } = mongoose;

const STATUSES = ['answering', 'evaluating', 'verified', 'inconclusive', 'rejected', 'withdrawn', 'closed', 'recovered'];
const OPEN_STATUSES = ['answering', 'evaluating'];
const MAX_ADAPTIVE_ROUNDS = 3;
const MAX_ADMIN_INFO_REQUESTS = 2;
// Claims that are not decided yet. When an item is claimed, every one of these on it is closed.
const UNDECIDED_STATUSES = ['answering', 'evaluating', 'inconclusive'];

const roundSchema = new Schema(
  {
    kind: { type: String, enum: ['predefined', 'adaptive', 'admin'], required: true },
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
    // Chat and handover (Phase 7). Handover needs BOTH people to confirm; then the item is `recovered`.
    verifiedAt: { type: Date },
    recoveredAt: { type: Date },
    handover: {
      type: new Schema({ finderAt: { type: Date }, claimantAt: { type: Date } }, { _id: false }),
      default: () => ({}),
    },
    // When each person last opened the chat, to count what they have not seen.
    lastRead: {
      type: new Schema({ finderAt: { type: Date }, claimantAt: { type: Date } }, { _id: false }),
      default: () => ({}),
    },
    adminInfoRequests: { type: Number, default: 0, min: 0, max: MAX_ADMIN_INFO_REQUESTS },
    // The administrator's decision on an inconclusive claim. The note is internal and never sent to users.
    decision: {
      type: new Schema(
        {
          by: { type: Schema.Types.ObjectId, required: true },
          at: { type: Date, required: true },
          outcome: { type: String, enum: ['verified', 'rejected'], required: true },
          note: { type: String, trim: true, maxlength: 1000 },
        },
        { _id: false },
      ),
      select: false,
    },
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
module.exports.MAX_ADMIN_INFO_REQUESTS = MAX_ADMIN_INFO_REQUESTS;
module.exports.UNDECIDED_STATUSES = UNDECIDED_STATUSES;
