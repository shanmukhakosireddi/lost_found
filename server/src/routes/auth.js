const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../config');
const User = require('../models/User');
const { registerSchema, loginSchema } = require('../validators/auth');
const { validateBody } = require('../middleware/validate');
const { authenticate, signToken } = require('../middleware/auth');
const { HttpError } = require('../utils/httpError');

const router = express.Router();

// Compared against when the email is unknown, so response time does not reveal
// whether an account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.bcryptRounds);

router.post('/register', validateBody(registerSchema), async (req, res) => {
  const { name, email, password } = req.body;
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  let user;
  try {
    // Role is fixed to "user" here. Anything the client sends for role/venue is ignored.
    user = await User.create({ name, email, passwordHash, role: 'user' });
  } catch (err) {
    if (err.code === 11000) throw new HttpError(409, 'Email is already registered');
    throw err;
  }
  res.status(201).json({ token: signToken(user), user: user.toPublic() });
});

router.post('/login', validateBody(loginSchema), async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
  // Said only after the password was right, so it does not reveal which emails exist.
  if (user.disabled) throw new HttpError(403, 'This account has been disabled. Contact a system administrator.');
  res.json({ token: signToken(user), user: user.toPublic() });
});

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user.toPublic() });
});

module.exports = router;