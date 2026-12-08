// Creates (or updates) a system admin account. It has no venue: it manages venues and admin accounts.
// Usage: SYSTEM_ADMIN_EMAIL=... SYSTEM_ADMIN_PASSWORD=... [SYSTEM_ADMIN_NAME=...] node scripts/seed-system-admin.js
// Values come from server/.env or the shell; nothing is hard-coded or committed. This is the only way to create one.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const { connectDb } = require('../src/db');

async function main() {
  const { SYSTEM_ADMIN_EMAIL, SYSTEM_ADMIN_PASSWORD, SYSTEM_ADMIN_NAME = 'System Admin' } = process.env;
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required');
  if (!SYSTEM_ADMIN_EMAIL || !SYSTEM_ADMIN_PASSWORD) throw new Error('SYSTEM_ADMIN_EMAIL and SYSTEM_ADMIN_PASSWORD are required');
  if (SYSTEM_ADMIN_PASSWORD.length < 8) throw new Error('SYSTEM_ADMIN_PASSWORD must be at least 8 characters');

  await connectDb(config.mongodbUri);
  const passwordHash = await bcrypt.hash(SYSTEM_ADMIN_PASSWORD, config.bcryptRounds);
  const user = await User.findOneAndUpdate(
    { email: SYSTEM_ADMIN_EMAIL.trim().toLowerCase() },
    { name: SYSTEM_ADMIN_NAME, passwordHash, role: 'system_admin', venueId: null, disabled: false, $inc: { tokenVersion: 1 } },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
  );
  console.log(`System admin ready: ${user.email}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
