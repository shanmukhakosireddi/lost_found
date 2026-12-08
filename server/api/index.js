// Vercel entry point: every request is rewritten here (see vercel.json). The Express app is built once per
// function instance and the MongoDB connection is reused between requests. Socket.IO is not attached, because
// serverless functions cannot hold sockets open; the client polls for new chat messages instead.
const config = require('../src/config');
const { connectDb } = require('../src/db');
const { createApp } = require('../src/app');

let app;
let ready;

function init() {
  config.assertRequiredConfig();
  return connectDb(config.mongodbUri, { serverSelectionTimeoutMS: 10000 }).then(() => {
    app = createApp();
  });
}

module.exports = async (req, res) => {
  try {
    ready ||= init();
    await ready;
  } catch (err) {
    ready = undefined; // try again on the next request
    console.error('Startup failed:', err.message);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Service unavailable' }));
    return;
  }
  app(req, res);
};
