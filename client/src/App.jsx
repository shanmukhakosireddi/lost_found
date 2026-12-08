import { Navigate, Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthContext.jsx';
import RequireAuth from './auth/RequireAuth.jsx';
import RequireVenue from './auth/RequireVenue.jsx';
import AdminAuditPage from './pages/admin/AdminAuditPage.jsx';
import AdminClaimPage from './pages/admin/AdminClaimPage.jsx';
import AdminClaimsPage from './pages/admin/AdminClaimsPage.jsx';
import AdminFlagsPage from './pages/admin/AdminFlagsPage.jsx';
import AdminHandoversPage from './pages/admin/AdminHandoversPage.jsx';
import AdminLayout from './pages/admin/AdminLayout.jsx';
import AdminOverviewPage from './pages/admin/AdminOverviewPage.jsx';
import AdminPeoplePage from './pages/admin/AdminPeoplePage.jsx';
import AdminReportsPage from './pages/admin/AdminReportsPage.jsx';
import AdminVenuePage from './pages/admin/AdminVenuePage.jsx';
import ChatPage from './pages/ChatPage.jsx';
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
import SystemAdminsPage from './pages/system/SystemAdminsPage.jsx';
import SystemAuditPage from './pages/system/SystemAuditPage.jsx';
import SystemLayout from './pages/system/SystemLayout.jsx';
import SystemVenuesPage from './pages/system/SystemVenuesPage.jsx';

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
        <Route
          path="/admin"
          element={
            <RequireAuth>
              <AdminLayout />
            </RequireAuth>
          }
        >
          <Route index element={<AdminOverviewPage />} />
          <Route path="claims" element={<AdminClaimsPage />} />
          <Route path="claims/:id" element={<AdminClaimPage />} />
          <Route path="reports" element={<AdminReportsPage />} />
          <Route path="flags" element={<AdminFlagsPage />} />
          <Route path="handovers" element={<AdminHandoversPage />} />
          <Route path="people" element={<AdminPeoplePage />} />
          <Route path="venue" element={<AdminVenuePage />} />
          <Route path="audit" element={<AdminAuditPage />} />
        </Route>
        <Route
          path="/system"
          element={
            <RequireAuth>
              <SystemLayout />
            </RequireAuth>
          }
        >
          <Route index element={<SystemVenuesPage />} />
          <Route path="admins" element={<SystemAdminsPage />} />
          <Route path="audit" element={<SystemAuditPage />} />
        </Route>
        {[
          ['/', <HomePage />],
          ['/reports', <MyReportsPage />],
          ['/reports/new', <NewReportPage />],
          ['/reports/:id', <ReportDetailPage />],
          ['/reports/:id/matches', <MatchesPage />],
          ['/claims', <MyClaimsPage />],
          ['/claims/:id', <ClaimPage />],
          ['/claims/:id/chat', <ChatPage />],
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