const mongoose = require('mongoose');
const { createApp } = require('./app');
const config = require('./config');
const { connectDb } = require('./db');

async function main() {
  config.assertRequiredConfig();
  await connectDb(config.mongodbUri);
  console.log('MongoDB connected');
  const server = createApp().listen(config.port, () => {
    console.log(`Server listening on port ${config.port}`);
  });

  const shutdown = () => server.close(() => mongoose.disconnect().then(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});