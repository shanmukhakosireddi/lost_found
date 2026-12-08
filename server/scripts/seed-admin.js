// Creates (or updates) an admin account bound to one venue.
// Usage: ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_NAME=... ADMIN_VENUE_NAME=... node scripts/seed-admin.js (the venue must exist: run seed:venue first)
// Values come from server/.env or the shell; nothing is hard-coded or committed.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const Venue = require('../src/models/Venue');
const { connectDb } = require('../src/db');

async function main() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME = 'Admin', ADMIN_VENUE_NAME } = process.env;
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required');
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required');
  if (ADMIN_PASSWORD.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
  if (!ADMIN_VENUE_NAME) throw new Error('ADMIN_VENUE_NAME is required');

  await connectDb(config.mongodbUri);
  const venue = await Venue.findOne({ name: ADMIN_VENUE_NAME.trim() }).collation({ locale: 'en', strength: 2 });
  if (!venue) throw new Error(`Venue "${ADMIN_VENUE_NAME}" not found. Run npm run seed:venue first.`);
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, config.bcryptRounds);
  const user = await User.findOneAndUpdate(
    { email: ADMIN_EMAIL.trim().toLowerCase() },
    { name: ADMIN_NAME, passwordHash, role: 'admin', venueId: venue._id },
    { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
  );
  console.log(`Admin ready: ${user.email} (venue ${user.venueId})`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());