import { Navigate } from 'react-router';
import { useAuth } from './AuthContext.jsx';

// Regular users must pick a venue before using the app. Admins are bound to one by the server.
export default function RequireVenue({ children }) {
  const { user } = useAuth();
  if (user.role === 'user' && !user.venueId) return <Navigate to="/venue" replace />;
  return children;
}