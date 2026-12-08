// Creates the demo venue if it does not exist yet. Safe to run repeatedly: an existing
// venue is left untouched so admin edits are never overwritten.
// Usage: npm run seed:venue   (needs MONGODB_URI in server/.env or the shell)
const mongoose = require('mongoose');
const config = require('../src/config');
const Venue = require('../src/models/Venue');
const { connectDb } = require('../src/db');

// Illustrative coordinates around a made-up campus. Replace through the admin API for real use.
const DEMO = {
  name: 'Demo University Campus',
  type: 'college',
  description: 'Sample campus used for development and demos.',
  coordinates: { lat: 17.385, lng: 78.4867 },
  areas: [
    {
      name: 'Main Library',
      coordinates: { lat: 17.3855, lng: 78.4872 },
      near: ['Cafeteria', 'Science Block'],
      zones: [
        { name: 'Ground Floor', kind: 'floor' },
        { name: 'First Floor', kind: 'floor' },
        { name: 'Reading Hall', kind: 'zone' },
      ],
    },
    {
      name: 'Cafeteria',
      coordinates: { lat: 17.3851, lng: 78.4875 },
      near: ['Main Library', 'Sports Complex'],
      zones: [{ name: 'Indoor Seating', kind: 'zone' }, { name: 'Outdoor Court', kind: 'zone' }],
    },
    {
      name: 'Sports Complex',
      coordinates: { lat: 17.3844, lng: 78.4881 },
      near: ['Cafeteria'],
      zones: [{ name: 'Gym', kind: 'zone' }, { name: 'Indoor Courts', kind: 'zone' }, { name: 'Changing Rooms', kind: 'zone' }],
    },
    {
      name: 'Science Block',
      coordinates: { lat: 17.3859, lng: 78.4863 },
      near: ['Main Library', 'Main Gate'],
      zones: [
        { name: 'Ground Floor', kind: 'floor' },
        { name: 'First Floor', kind: 'floor' },
        { name: 'Second Floor', kind: 'floor' },
      ],
    },
    {
      name: 'Main Gate',
      coordinates: { lat: 17.3846, lng: 78.4858 },
      near: ['Science Block'],
      zones: [{ name: 'Security Desk', kind: 'zone' }, { name: 'Bus Stop', kind: 'zone' }],
    },
  ],
};

function buildVenueDoc(demo) {
  const ids = new Map(demo.areas.map((a) => [a.name, new mongoose.Types.ObjectId()]));
  return {
    name: demo.name,
    type: demo.type,
    description: demo.description,
    coordinates: demo.coordinates,
    areas: demo.areas.map((a) => ({
      _id: ids.get(a.name),
      name: a.name,
      coordinates: a.coordinates,
      nearbyAreaIds: a.near.map((n) => ids.get(n)),
      zones: a.zones,
    })),
  };
}

async function main() {
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required');
  await connectDb(config.mongodbUri);
  await Venue.init();
  const existing = await Venue.findOne({ name: DEMO.name }).collation({ locale: 'en', strength: 2 });
  if (existing) {
    console.log(`Venue already exists: "${existing.name}" (${existing._id}). Nothing changed.`);
    return;
  }
  const venue = await Venue.create(buildVenueDoc(DEMO));
  console.log(`Created venue "${venue.name}" (${venue._id}) with ${venue.areas.length} areas.`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());