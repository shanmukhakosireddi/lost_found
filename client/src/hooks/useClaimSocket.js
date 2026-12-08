import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { BASE_URL } from '../api.js';

// Live updates for one claim's chat. The page works without it: messages are sent and loaded over normal
// requests, and this only makes the other person's messages and handover appear without a refresh.
// state: 'connecting' | 'live' | 'offline'
// Set VITE_REALTIME=off where the server cannot hold sockets open (serverless hosting): the chat page then polls.
export const REALTIME_ENABLED = import.meta.env.VITE_REALTIME !== 'off';

export function useClaimSocket(claimId, token, { onMessage, onHandover }) {
  const [state, setState] = useState(REALTIME_ENABLED ? 'connecting' : 'offline');
  const handlers = useRef({ onMessage, onHandover });
  useEffect(() => {
    handlers.current = { onMessage, onHandover };
  });

  useEffect(() => {
    if (!claimId || !token || !REALTIME_ENABLED) return undefined;
    const socket = io(BASE_URL, { auth: { token }, transports: ['websocket'] });
    // Runs on every (re)connection: rooms are forgotten when the connection drops.
    socket.on('connect', () => {
      socket.emit('join', claimId, (reply) => setState(reply?.ok ? 'live' : 'offline'));
    });
    socket.on('disconnect', () => setState('offline'));
    socket.on('connect_error', () => setState('offline'));
    socket.on('message', (message) => handlers.current.onMessage?.(message));
    socket.on('handover', (event) => handlers.current.onHandover?.(event));
    return () => {
      socket.disconnect();
    };
  }, [claimId, token]);

  return state;
}
