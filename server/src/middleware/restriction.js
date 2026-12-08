const User = require('../models/User');
const { HttpError } = require('../utils/httpError');

// A venue admin can restrict a user in THEIR venue. Restricted users cannot file new reports, claims or
// flags there; everything else (signing in, their own items) keeps working. The check is by the venue the
// user is in now, so a restriction by venue A has no effect on the same user at venue B.
async function blockIfRestricted(req, res, next) {
  if (req.user.venueId && (await User.exists({ _id: req.user._id, 'restrictions.venueId': req.user.venueId }))) {
    throw new HttpError(403, 'Your account is restricted from filing reports, claims or flags at this venue. Contact the venue administrators.');
  }
  next();
}

module.exports = { blockIfRestricted };
