const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');
const { HttpError } = require('../utils/httpError');

const JWT_ALGORITHM = 'HS256';

// Shared by the HTTP and socket layers. Tokens carry the version the user had when they were issued.
function signTokenFor(user) {
  return jwt.sign({ sub: user._id.toString(), tv: user.tokenVersion || 0 }, config.jwtSecret, {
    algorithm: JWT_ALGORITHM,
    expiresIn: config.jwtExpiresIn,
  });
}

const tokenIsCurrent = (payload, user) => !user.disabled && (payload.tv || 0) === (user.tokenVersion || 0);

// Verifies the token, then loads the user from the database. Role and venue are
// always read from the database, never from the token or the request.
async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new HttpError(401, 'Authentication required');
  }

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: [JWT_ALGORITHM] });
  } catch {
    throw new HttpError(401, 'Invalid or expired token');
  }

  const user = typeof payload.sub === 'string' ? await User.findById(payload.sub) : null;
  if (!user || !tokenIsCurrent(payload, user)) throw new HttpError(401, 'Invalid or expired token');

  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) throw new HttpError(401, 'Authentication required');
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'Forbidden');
    next();
  };
}

// Admin-only guard: the venue being accessed must be the admin's own venue.
// `getVenueId` reads the venue id from the request (route param by default).
function requireVenueAccess(getVenueId = (req) => req.params.venueId) {
  return (req, res, next) => {
    if (!req.user) throw new HttpError(401, 'Authentication required');
    if (req.user.role !== 'admin' || !req.user.venueId) throw new HttpError(403, 'Forbidden');
    const requested = getVenueId(req);
    if (typeof requested !== 'string' || requested !== req.user.venueId.toString()) {
      throw new HttpError(403, 'Forbidden');
    }
    next();
  };
}

module.exports = { signToken: signTokenFor, tokenIsCurrent, authenticate, requireRole, requireVenueAccess };