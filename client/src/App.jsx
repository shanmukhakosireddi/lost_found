import { Navigate, Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthContext.jsx';
import RequireAuth from './auth/RequireAuth.jsx';
import RequireVenue from './auth/RequireVenue.jsx';
import ClaimPage from './pages/ClaimPage.jsx';
import HomePage from './pages/HomePage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import MatchesPage from './pages/MatchesPage.jsx';
import MyClaimsPage from './pages/MyClaimsPage.jsx';
import MyReportsPage from './pages/MyReportsPage.jsx';
import NewReportPage from './pages/NewReportPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import ReportDetailPage from './pages/ReportDetailPage.jsx';
import VenuePage from './pages/VenuePage.jsx';

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route
          path="/venue"
          element={
            <RequireAuth>
              <VenuePage />
            </RequireAuth>
          }
        />
        {[
          ['/', <HomePage />],
          ['/reports', <MyReportsPage />],
          ['/reports/new', <NewReportPage />],
          ['/reports/:id', <ReportDetailPage />],
          ['/reports/:id/matches', <MatchesPage />],
          ['/claims', <MyClaimsPage />],
          ['/claims/:id', <ClaimPage />],
        ].map(([path, page]) => (
          <Route
            key={path}
            path={path}
            element={
              <RequireAuth>
                <RequireVenue>{page}</RequireVenue>
              </RequireAuth>
            }
          />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}