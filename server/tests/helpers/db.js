const crypto = require('crypto');
const mongoose = require('mongoose');

// Each test file gets its own database so files can run in parallel.
async function connectTestDb() {
  await mongoose.connect(process.env.TEST_MONGODB_URI, {
    dbName: `test_${crypto.randomBytes(6).toString('hex')}`,
    // Jest's CommonJS sandbox cannot run the driver's dynamic import('os'), which leaves the
    // handshake metadata empty and the server rejects the connection. Supply `os` directly.
    runtimeAdapters: { os: require('os') },
  });
}

async function clearDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

async function disconnectTestDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

module.exports = { connectTestDb, clearDb, disconnectTestDb };