const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const config = require('../config');
const Claim = require('../models/Claim');
const User = require('../models/User');
const { tokenIsCurrent } = require('../middleware/auth');

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const MAX_ROOMS_PER_SOCKET = 20;
const room = (claimId) => `claim:${claimId}`;

// Real-time push for chat. The database and the REST routes stay the source of truth: messages are saved
// and authorised there, and this layer only tells the other person's open page that something happened.
// Nothing a socket sends is trusted for identity: who you are comes from the token at connection time, and
// every join is checked against the database again.
function attachRealtime(httpServer, { app, corsOrigin = config.clientOrigin } = {}) {
  const io = new Server(httpServer, { cors: { origin: corsOrigin } });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) return next(new Error('Authentication required'));
      const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
      const user = typeof payload.sub === 'string' ? await User.findById(payload.sub) : null;
      // Chat is for the two people of a claim. Administrators have no part in it.
      if (!user || user.role !== 'user' || !tokenIsCurrent(payload, user)) return next(new Error('Authentication required'));
      socket.data.userId = user._id.toString();
      return next();
    } catch {
      return next(new Error('Authentication required'));
    }
  });

  io.on('connection', (socket) => {
    // join(claimId, ack): allowed only for the claimant or finder of a verified claim.
    socket.on('join', async (claimId, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (typeof claimId !== 'string' || !OBJECT_ID.test(claimId)) return reply({ ok: false, error: 'Not found' });
        if (socket.rooms.size > MAX_ROOMS_PER_SOCKET) return reply({ ok: false, error: 'Too many open chats' });
        const claim = await Claim.findOne({
          _id: claimId,
          status: 'verified',
          $or: [{ claimantId: socket.data.userId }, { finderId: socket.data.userId }],
        }).select('_id');
        if (!claim) return reply({ ok: false, error: 'Not found' });
        await socket.join(room(claimId));
        return reply({ ok: true });
      } catch {
        return reply({ ok: false, error: 'Something went wrong' });
      }
    });

    socket.on('leave', (claimId) => {
      if (typeof claimId === 'string' && OBJECT_ID.test(claimId)) socket.leave(room(claimId));
    });
  });

  const realtime = {
    emitToClaim(claimId, event, payload) {
      io.to(room(claimId.toString())).emit(event, payload);
    },
    close: () => new Promise((resolve) => io.close(() => resolve())),
  };
  if (app) app.locals.realtime = realtime;
  return { io, realtime };
}

module.exports = { attachRealtime };
