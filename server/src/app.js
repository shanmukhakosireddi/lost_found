const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const authRoutes = require('./routes/auth');
const venueRoutes = require('./routes/venues');
const { createReportRoutes } = require('./routes/reports');
const { createClaimRoutes } = require('./routes/claims');
const { createChatRoutes } = require('./routes/chat');
const { createAdminRoutes } = require('./routes/admin');
const { createSystemRoutes } = require('./routes/system');
const { createFlagRoutes } = require('./routes/flags');
const { createImageStorage } = require('./services/imageStorage');
const { createAiClient } = require('./services/aiClient');
const { HttpError } = require('./utils/httpError');

function createApp({
  authRateLimitMax = config.authRateLimitMax,
  reportRateLimitMax = config.reportRateLimitMax,
  matchRateLimitMax = config.matchRateLimitMax,
  claimRateLimitMax = config.claimRateLimitMax,
  flagRateLimitMax = config.flagRateLimitMax,
  chatRateLimitMax = config.chatRateLimitMax,
  imageStorage = createImageStorage(config.cloudinary),
  aiClient = createAiClient({ baseUrl: config.aiServiceUrl, token: config.aiInternalToken }),
} = {}) {
  const app = express();
  // Render and similar hosts put one proxy in front; needed for correct client IPs.
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'server' });
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many attempts, please try again later' },
  });
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/venues', venueRoutes);

  const reportCreateLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: reportRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many reports submitted, please try again later' },
  });
  const matchLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: matchRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many match requests, please try again later' },
  });
  const reportRoutes = createReportRoutes({ imageStorage, aiClient, createLimiter: reportCreateLimiter, matchLimiter });
  app.locals.idle = reportRoutes.idle; // tests wait on this for background embedding
  app.use('/api/reports', reportRoutes);

  const claimLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: claimRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many claim requests, please try again later' },
  });
  // Chat and handover first, so '/api/claims/unread' is not mistaken for a claim id. Both routers share the prefix.
  app.locals.realtime = { emitToClaim() {}, close: async () => {} }; // replaced by the socket layer when serving
  app.use('/api/claims', createChatRoutes({ rateLimitMax: chatRateLimitMax }));
  app.use('/api/claims', createClaimRoutes({ aiClient, createLimiter: claimLimiter }));

  const flagLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: flagRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many reports of problems, please try again later' },
  });
  app.use('/api/flags', createFlagRoutes({ createLimiter: flagLimiter }));
  app.use('/api/admin', createAdminRoutes());
  app.use('/api/system', createSystemRoutes());

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.name === 'ValidationError') {
      const details = Object.values(err.errors || {}).map((e) => ({ path: e.path, message: e.message }));
      return res.status(400).json({ error: 'Validation failed', details });
    }
    if (err.name === 'VersionError') {
      return res.status(409).json({ error: 'This venue was changed by someone else. Reload and try again.' });
    }
    const status = err.status ?? err.statusCode;
    if (status >= 400 && status < 500) {
      const body = { error: err.expose ? err.message : 'Bad request' };
      if (err.details) body.details = err.details;
      return res.status(status).json(body);
    }
    // Deliberate 5xx answers (e.g. 502 upstream failure, 503 not configured) keep their status and message.
    if (err instanceof HttpError && status >= 500 && status < 600) {
      return res.status(status).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };