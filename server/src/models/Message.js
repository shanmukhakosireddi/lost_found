const mongoose = require('mongoose');

const { Schema } = mongoose;

const MAX_MESSAGE_LENGTH = 1000;

// One chat message between the two people of a verified claim. `from` is a role, never an account id,
// so a message cannot reveal who is behind it beyond "the finder" or "the claimant".
const messageSchema = new Schema(
  {
    claimId: { type: Schema.Types.ObjectId, required: true },
    from: { type: String, enum: ['claimant', 'finder'], required: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: MAX_MESSAGE_LENGTH },
    // Set once the claim is finished (recovered or reopened). MongoDB deletes the message after this time.
    expiresAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ claimId: 1, _id: -1 });
messageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('Message', messageSchema);
module.exports.MAX_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH;
