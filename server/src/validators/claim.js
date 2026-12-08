const { z } = require('zod');

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

const createClaimSchema = z.object({ foundReportId: objectId, lostReportId: objectId });

const MAX_ANSWER_CHARS = 500;
const answersSchema = z.object({
  answers: z
    .array(z.string().trim().min(1, 'Please answer every question').max(MAX_ANSWER_CHARS, `Keep each answer under ${MAX_ANSWER_CHARS} characters`))
    .min(1)
    .max(6),
});

module.exports = { createClaimSchema, answersSchema, MAX_ANSWER_CHARS };
