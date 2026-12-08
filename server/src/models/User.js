const mongoose = require('mongoose');

const ROLES = ['user', 'admin', 'system_admin'];

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    role: { type: String, enum: ROLES, default: 'user', required: true },
    // Venue documents arrive in Phase 2. An admin is bound to exactly one venue.
    venueId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      required: [
        function venueRequiredForAdmin() {
          return this.role === 'admin';
        },
        'An admin must be assigned to a venue',
      ],
    },
    // A disabled account cannot sign in and its tokens stop working. Set only by a system admin.
    disabled: { type: Boolean, default: false },
    // Bumped when a system admin resets the password, which signs the person out everywhere.
    tokenVersion: { type: Number, default: 0 },
    // Venue-scoped restrictions set by that venue's admin: no new reports, claims or flags there.
    // The user can still sign in and see their own items. Never returned by the API.
    restrictions: {
      type: [
        new mongoose.Schema(
          {
            venueId: { type: mongoose.Schema.Types.ObjectId, required: true },
            reason: { type: String, trim: true, maxlength: 300 },
            at: { type: Date, required: true },
            by: { type: mongoose.Schema.Types.ObjectId, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
      select: false,
    },
  },
  { timestamps: true },
);

userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    email: this.email,
    name: this.name,
    role: this.role,
    venueId: this.venueId ? this.venueId.toString() : null,
  };
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;