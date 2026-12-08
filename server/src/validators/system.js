const { z } = require('zod');
const bcrypt = require('bcryptjs');
const { VENUE_TYPES } = require('../models/Venue');

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const name = z.string().trim().min(1, 'Name is required').max(100);
const coordinates = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => !bcrypt.truncates(p), 'Password must be at most 72 bytes');

const venueCreateSchema = z.object({
  name,
  type: z.enum(VENUE_TYPES),
  description: z.string().trim().max(500).optional(),
  coordinates: coordinates.optional(),
});
const venuePatchSchema = z
  .object({ name, type: z.enum(VENUE_TYPES), description: z.string().trim().max(500), coordinates: coordinates.nullable() })
  .partial()
  .refine((o) => Object.keys(o).length > 0, 'Provide at least one field to change');

const adminCreateSchema = z.object({
  name,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password,
  venueId: objectId,
});
const assignSchema = z.object({ venueId: objectId, confirm: z.boolean().optional() });
const confirmSchema = z.object({ confirm: z.boolean().optional() });
const passwordSchema = z.object({ password });
const pageQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) });

module.exports = {
  venueCreateSchema,
  venuePatchSchema,
  adminCreateSchema,
  assignSchema,
  confirmSchema,
  passwordSchema,
  pageQuerySchema,
};
