const mongoose = require('mongoose');

const { Schema } = mongoose;

const VENUE_TYPES = ['college', 'institution', 'event'];
const ZONE_KINDS = ['floor', 'zone'];
const MAX_AREAS = 100;
const MAX_ZONES_PER_AREA = 50;

const coordinatesSchema = new Schema(
  {
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false },
);

const name = { type: String, required: true, trim: true, minlength: 1, maxlength: 100 };

const zoneSchema = new Schema({
  name,
  kind: { type: String, enum: ZONE_KINDS, default: 'zone' },
  description: { type: String, trim: true, maxlength: 300 },
  archived: { type: Boolean, default: false },
});

const areaSchema = new Schema({
  name,
  coordinates: { type: coordinatesSchema, default: undefined },
  // Areas that are physically close. Used by matching (Phase 4) when coordinates are missing.
  nearbyAreaIds: { type: [Schema.Types.ObjectId], default: [] },
  zones: {
    type: [zoneSchema],
    validate: [(v) => v.length <= MAX_ZONES_PER_AREA, `An area can have at most ${MAX_ZONES_PER_AREA} zones`],
  },
  archived: { type: Boolean, default: false },
});

const venueSchema = new Schema(
  {
    name,
    type: { type: String, enum: VENUE_TYPES, required: true },
    description: { type: String, trim: true, maxlength: 500 },
    coordinates: { type: coordinatesSchema, default: undefined },
    // Archived venues are hidden from the public list and cannot be joined; nothing is deleted.
    archived: { type: Boolean, default: false },
    areas: {
      type: [areaSchema],
      validate: [(v) => v.length <= MAX_AREAS, `A venue can have at most ${MAX_AREAS} areas`],
    },
  },
  { timestamps: true },
);

// Venue names are unique regardless of letter case.
venueSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

const coords = (c) => (c ? { lat: c.lat, lng: c.lng } : null);

// Archived areas/zones are hidden unless the caller (the venue's own admin) asks for them.
venueSchema.methods.toPublic = function toPublic({ includeArchived = false } = {}) {
  const keep = (item) => includeArchived || !item.archived;
  return {
    id: this._id.toString(),
    name: this.name,
    type: this.type,
    description: this.description || '',
    coordinates: coords(this.coordinates),
    areas: this.areas.filter(keep).map((area) => ({
      id: area._id.toString(),
      name: area.name,
      coordinates: coords(area.coordinates),
      nearbyAreaIds: area.nearbyAreaIds.map(String),
      archived: area.archived,
      zones: area.zones.filter(keep).map((zone) => ({
        id: zone._id.toString(),
        name: zone.name,
        kind: zone.kind,
        description: zone.description || '',
        archived: zone.archived,
      })),
    })),
  };
};

module.exports = mongoose.model('Venue', venueSchema);
module.exports.VENUE_TYPES = VENUE_TYPES;
module.exports.ZONE_KINDS = ZONE_KINDS;