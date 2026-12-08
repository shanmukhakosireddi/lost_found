import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.jsx';
import { apiRequest } from '../api.js';

// Loads GET `path` with the signed-in user's token. Pass null to skip loading.
// Returns { data, error, loading, reload } so callers can show loading, error and retry states.
export function useApiData(path) {
  const { token } = useAuth();
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    apiRequest(path, { token })
      .then((data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!cancelled) setState({ data: null, error, loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [path, token, attempt]);

  const reload = useCallback(() => {
    setState({ data: null, error: null, loading: true });
    setAttempt((n) => n + 1);
  }, []);

  return { data: path ? state.data : null, error: path ? state.error : null, loading: Boolean(path) && state.loading, reload };
}