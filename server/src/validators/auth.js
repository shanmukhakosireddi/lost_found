const { z } = require('zod');
const bcrypt = require('bcryptjs');

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .refine((p) => !bcrypt.truncates(p), 'Password must be at most 72 bytes'),
});

// Login does not enforce password rules; it only needs a string to compare.
const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(1024),
});

module.exports = { registerSchema, loginSchema };