const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const config = require('./config');
const authRoutes = require('./routes/auth');
const venueRoutes = require('./routes/venues');

function createApp({ authRateLimitMax = config.authRateLimitMax } = {}) {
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
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };