const { z } = require('zod');
const { VENUE_TYPES, ZONE_KINDS } = require('../models/Venue');

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const name = z.string().trim().min(1, 'Name is required').max(100);
const coordinates = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

// PATCH bodies: every field optional, but at least one must be present.
const patchOf = (shape) =>
  z.object(shape).partial().refine((o) => Object.keys(o).length > 0, 'Provide at least one field to change');

const venuePatchSchema = patchOf({
  name,
  type: z.enum(VENUE_TYPES),
  description: z.string().trim().max(500),
  coordinates: coordinates.nullable(),
});

const areaShape = {
  name,
  coordinates: coordinates.nullable(),
  nearbyAreaIds: z.array(objectId).max(20),
};
const areaCreateSchema = z.object({ ...areaShape, name, coordinates: areaShape.coordinates.optional(), nearbyAreaIds: areaShape.nearbyAreaIds.optional() });
const areaPatchSchema = patchOf({ ...areaShape, archived: z.boolean() });

const zoneShape = {
  name,
  kind: z.enum(ZONE_KINDS),
  description: z.string().trim().max(300),
};
const zoneCreateSchema = z.object({ ...zoneShape, kind: zoneShape.kind.optional(), description: zoneShape.description.optional() });
const zonePatchSchema = patchOf({ ...zoneShape, archived: z.boolean() });

module.exports = { venuePatchSchema, areaCreateSchema, areaPatchSchema, zoneCreateSchema, zonePatchSchema };