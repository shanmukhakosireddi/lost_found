const { z } = require('zod');
const { MAX_MESSAGE_LENGTH } = require('../models/Message');

const messageSchema = z.object({ text: z.string().trim().min(1, 'Write a message').max(MAX_MESSAGE_LENGTH) });
const pageQuerySchema = z.object({
  before: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

module.exports = { messageSchema, pageQuerySchema };
