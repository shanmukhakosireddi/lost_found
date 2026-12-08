const mongoose = require('mongoose');

async function connectDb(uri, options = {}) {
  await mongoose.connect(uri, options);
  return mongoose.connection;
}

module.exports = { connectDb };