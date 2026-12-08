const mongoose = require('mongoose');
const { CATEGORY_IDS } = require('../constants/categories');

const { Schema } = mongoose;

const KINDS = ['lost', 'found'];
const STATUSES = ['active', 'claimed', 'recovered', 'closed'];

const coordinatesSchema = new Schema(
  {
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false },
);

const reportSchema = new Schema(
  {
    kind: { type: String, enum: KINDS, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    venueId: { type: Schema.Types.ObjectId, required: true },
    category: { type: String, enum: CATEGORY_IDS, required: true },
    description: { type: String, trim: true, maxlength: 1000 },
    // Up to 4 photos; the first is the one matching analyses.
    images: {
      type: [new Schema({ url: { type: String, required: true }, publicId: { type: String, required: true } }, { _id: false })],
      default: undefined,
      validate: { validator: (v) => !v || v.length <= 4, message: 'A report can have at most 4 photos' },
    },
    // Legacy single photo from before multi-photo support. Read-only: new writes use `images`.
    image: {
      type: new Schema({ url: { type: String, required: true }, publicId: { type: String, required: true } }, { _id: false }),
      default: undefined,
    },
    occurredAt: { type: Date, required: true },
    status: { type: String, enum: STATUSES, default: 'active', required: true },
    location: {
      areaId: { type: Schema.Types.ObjectId },
      zoneId: { type: Schema.Types.ObjectId },
      coordinates: { type: coordinatesSchema, default: undefined },
      landmark: { type: String, trim: true, maxlength: 200 },
    },
    // Found reports only. Never returned unless a query explicitly selects it ("+privateDetails").
    privateDetails: { type: String, trim: true, maxlength: 1000, select: false },
    // Phase 4: cached embeddings. Never returned by any endpoint (select: false, and the owner
    // view lists its fields explicitly). `contentRev` goes up whenever the photo, description or
    // category changes, so stale vectors are never stored over a newer edit.
    // Set when a venue admin takes the report down. The reason stays internal (select: false).
    removedByAdmin: { type: Boolean, default: undefined },
    moderation: {
      type: new Schema({ by: Schema.Types.ObjectId, at: Date, reason: String }, { _id: false }),
      select: false,
    },
    contentRev: { type: Number, default: 0 },
    embedState: { type: String, enum: ['pending', 'done', 'failed'], default: 'pending' },
    imageEmbedding: { type: [Number], select: false, default: undefined },
    textEmbedding: { type: [Number], select: false, default: undefined },
  },
  { timestamps: true },
);

reportSchema.index({ userId: 1, createdAt: -1 });
// Used by matching in Phase 4: same venue, opposite kind, active, same category.
reportSchema.index({ venueId: 1, kind: 1, status: 1, category: 1 });

module.exports = mongoose.model('Report', reportSchema);
module.exports.KINDS = KINDS;
module.exports.STATUSES = STATUSES;