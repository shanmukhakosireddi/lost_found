const mongoose = require('mongoose');

const ROLES = ['user', 'admin'];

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