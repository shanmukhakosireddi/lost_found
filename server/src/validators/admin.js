const { z } = require('zod');
const { CATEGORY_IDS } = require('../constants/categories');
const { KINDS, STATUSES: REPORT_STATUSES } = require('../models/Report');
const { REASONS } = require('../models/Flag');

const page = z.coerce.number().int().min(1).max(10000).default(1);
const text = (max) => z.string().trim().min(1, 'This is required').max(max);

const claimsQuerySchema = z.object({ queue: z.enum(['review', 'awaiting', 'decided']).default('review'), page });
const reportsQuerySchema = z.object({
  kind: z.enum(KINDS).optional(),
  status: z.enum(REPORT_STATUSES).optional(),
  category: z.enum(CATEGORY_IDS).optional(),
  flagged: z.enum(['true']).optional(),
  page,
});
const flagsQuerySchema = z.object({ status: z.enum(['open', 'dismissed', 'actioned']).default('open'), page });
const pageQuerySchema = z.object({ page });

const handoverActionSchema = z.object({ action: z.enum(['recovered', 'reopen']), note: text(500) });
const decisionSchema = z.object({ outcome: z.enum(['verified', 'rejected']), note: text(1000) });
const infoRequestSchema = z.object({ questions: z.array(text(200)).min(1).max(3) });
const takedownSchema = z.object({ reason: text(500) });
const resolveFlagSchema = z.object({ outcome: z.enum(['dismissed', 'actioned']), note: z.string().trim().max(500).optional() });
const restrictionSchema = z.object({ reason: text(300) });
const flagCreateSchema = z.object({
  reportId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id'),
  reason: z.enum(REASONS),
  note: z.string().trim().max(300).optional(),
});

module.exports = {
  claimsQuerySchema,
  reportsQuerySchema,
  flagsQuerySchema,
  pageQuerySchema,
  decisionSchema,
  handoverActionSchema,
  infoRequestSchema,
  takedownSchema,
  resolveFlagSchema,
  restrictionSchema,
  flagCreateSchema,
};
