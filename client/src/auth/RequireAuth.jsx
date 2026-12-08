import { Navigate, useLocation } from 'react-router';
import { useAuth } from './AuthContext.jsx';

export default function RequireAuth({ children }) {
  const { status, retry } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <p role="status" className="p-8 text-neutral-500">Loading…</p>;
  }
  if (status === 'error') {
    return (
      <div role="alert" className="mx-auto max-w-md p-8">
        <p className="text-neutral-800">We could not reach the server.</p>
        <button type="button" onClick={retry} className="mt-4 rounded-full border border-neutral-900 px-5 py-2 text-sm">
          Try again
        </button>
      </div>
    );
  }
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return children;
}