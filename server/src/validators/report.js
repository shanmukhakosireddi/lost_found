const { z } = require('zod');
const { CATEGORY_IDS } = require('../constants/categories');
const { KINDS, STATUSES } = require('../models/Report');

// Bodies arrive as multipart form fields (all strings) or JSON, so values are coerced.
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const blankToUndefined = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const FIVE_MINUTES = 5 * 60 * 1000;
const ONE_YEAR = 365 * 24 * 60 * 60 * 1000;

const occurredAt = z.coerce.date().refine((d) => {
  const now = Date.now();
  return d.getTime() <= now + FIVE_MINUTES && d.getTime() >= now - ONE_YEAR;
}, 'Date must be within the last year and not in the future');

const optionalText = (max) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());
const optionalCoord = (min, max) => z.preprocess(blankToUndefined, z.coerce.number().min(min).max(max).optional());

function requireBothCoords(value, ctx) {
  if ((value.lat === undefined) !== (value.lng === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['lat'], message: 'Provide both latitude and longitude, or neither' });
  }
}

const createReportSchema = z
  .object({
    kind: z.enum(KINDS),
    category: z.enum(CATEGORY_IDS),
    description: optionalText(1000),
    occurredAt: z.preprocess(blankToUndefined, occurredAt.optional()),
    areaId: z.preprocess(blankToUndefined, objectId.optional()),
    zoneId: z.preprocess(blankToUndefined, objectId.optional()),
    landmark: optionalText(200),
    lat: optionalCoord(-90, 90),
    lng: optionalCoord(-180, 180),
    privateDetails: optionalText(1000),
  })
  .superRefine(requireBothCoords)
  .superRefine((v, ctx) => {
    if (v.zoneId && !v.areaId) ctx.addIssue({ code: 'custom', path: ['zoneId'], message: 'Choose an area before a zone' });
    if (v.kind === 'lost' && v.privateDetails) {
      ctx.addIssue({ code: 'custom', path: ['privateDetails'], message: 'Private details apply to found items only' });
    }
  });

// PATCH: only the fields present are changed. An empty string clears an optional field.
const clearable = (schema) => z.union([z.literal(''), schema]);
// URLs of photos to remove: a JSON array in a form field, or a real array in a JSON body.
const idList = z.preprocess(
  (v) => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  },
  z.array(z.string().min(1).max(1000)).max(4),
);

const patchReportSchema = z
  .object({
    category: z.enum(CATEGORY_IDS),
    description: z.string().trim().max(1000),
    occurredAt,
    areaId: clearable(objectId),
    zoneId: clearable(objectId),
    landmark: z.string().trim().max(200),
    lat: clearable(z.coerce.number().min(-90).max(90)),
    lng: clearable(z.coerce.number().min(-180).max(180)),
    privateDetails: z.string().trim().max(1000),
    removeImages: idList,
  })
  .partial()
  .superRefine((v, ctx) => {
    const bothClear = v.lat === '' && v.lng === '';
    const bothSet = typeof v.lat === 'number' && typeof v.lng === 'number';
    const neither = v.lat === undefined && v.lng === undefined;
    if (!bothClear && !bothSet && !neither) {
      ctx.addIssue({ code: 'custom', path: ['lat'], message: 'Provide both latitude and longitude, or neither' });
    }
  });

const listQuerySchema = z.object({
  kind: z.enum(KINDS).optional(),
  status: z.enum(STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

module.exports = { createReportSchema, patchReportSchema, listQuerySchema };