import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../api.js';

const TOKEN_KEY = 'lf_token';
const AuthContext = createContext(null);

// status: 'loading' (checking a saved token) | 'authenticated' | 'anonymous' | 'error' (server unreachable)
export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(() => (localStorage.getItem(TOKEN_KEY) ? 'loading' : 'anonymous'));
  const [attempt, setAttempt] = useState(0);

  // Restore the session from a saved token by asking the server who it belongs to.
  useEffect(() => {
    if (!token || user) return undefined;
    let cancelled = false;
    apiRequest('/api/auth/me', { token })
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        setStatus('authenticated');
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
          setStatus('anonymous');
        } else {
          setStatus('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, user, attempt]);

  const startSession = useCallback((data) => {
    localStorage.setItem(TOKEN_KEY, data.token);
    setToken(data.token);
    setUser(data.user);
    setStatus('authenticated');
  }, []);

  const login = useCallback(
    async (email, password) => startSession(await apiRequest('/api/auth/login', { method: 'POST', body: { email, password } })),
    [startSession],
  );

  const register = useCallback(
    async (name, email, password) =>
      startSession(await apiRequest('/api/auth/register', { method: 'POST', body: { name, email, password } })),
    [startSession],
  );

  const joinVenue = useCallback(
    async (venueId) => {
      const data = await apiRequest(`/api/venues/${venueId}/join`, { method: 'POST', token });
      setUser(data.user);
    },
    [token],
  );

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setStatus('anonymous');
  }, []);

  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  const value = useMemo(
    () => ({ user, token, status, login, register, joinVenue, logout, retry }),
    [user, token, status, login, register, joinVenue, logout, retry],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}