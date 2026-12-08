require('dotenv').config({ quiet: true });

const config = {
  port: Number(process.env.PORT) || 4000,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  aiServiceUrl: process.env.AI_SERVICE_URL || 'http://localhost:8000',
  aiInternalToken: process.env.INTERNAL_TOKEN,
  mongodbUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1d',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 10,
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX) || 20,
  reportRateLimitMax: Number(process.env.REPORT_RATE_LIMIT_MAX) || 30,
  matchRateLimitMax: Number(process.env.MATCH_RATE_LIMIT_MAX) || 60,
  flagRateLimitMax: Number(process.env.FLAG_RATE_LIMIT_MAX) || 20,
  claimRateLimitMax: Number(process.env.CLAIM_RATE_LIMIT_MAX) || 30,
  chatRateLimitMax: Number(process.env.CHAT_RATE_LIMIT_MAX) || 60,
  messageRetentionDays: Number(process.env.MESSAGE_RETENTION_DAYS) || 30,
  stuckHandoverDays: Number(process.env.STUCK_HANDOVER_DAYS) || 7,
  maxOpenClaims: Number(process.env.MAX_OPEN_CLAIMS) || 5,
  maxActiveReports: Number(process.env.MAX_ACTIVE_REPORTS) || 50,
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
};

// Called at startup (not at import) so tests can set their own env first.
function assertRequiredConfig() {
  if (!config.mongodbUri) throw new Error('MONGODB_URI is required');
  if (!config.jwtSecret || config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET is required and must be at least 32 characters');
  }
}

module.exports = config;
module.exports.assertRequiredConfig = assertRequiredConfig;