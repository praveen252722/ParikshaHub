import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Shell } from './components/ui';
import { homeFor, useAuth } from './lib/auth';
import type { Role } from './lib/api';
import { HomePage } from './pages/Home';
import { LoginPage } from './pages/Login';
import { RegisterPage } from './pages/Register';
import { PublicResultsPage } from './pages/PublicResults';
import { CandidateDashboard } from './pages/CandidateDashboard';
import { ApplyRecruitmentPage } from './pages/ApplyRecruitment';
import { CentreSelectionPage } from './pages/CentreSelection';
import { ScannerPage } from './pages/Scanner';
import { DepartmentPage } from './pages/Department';
import { AdminLayout } from './pages/admin/AdminOverview';
import { AdminWorkflow } from './pages/admin/AdminWorkflow';
import { AdminApplications } from './pages/admin/AdminApplications';
import { AdminRecruitments } from './pages/admin/AdminRecruitments';
import { AdminExamination } from './pages/admin/AdminExamination';
import { AdminEvaluation } from './pages/admin/AdminEvaluation';
import { AdminNotifications } from './pages/admin/AdminNotifications';

function RequireRole({ roles, children }: { roles: Role[]; children: ReactElement }) {
  const { session } = useAuth();
  const location = useLocation();
  if (session === null) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (!roles.includes(session.role)) {
    return <Navigate to={homeFor(session.role)} replace />;
  }
  return children;
}

/**
 * The admin console is a staff-only route. A candidate session must not be
 * silently redirected to the candidate dashboard; send them to the admin
 * login instead so /admin cannot be mistaken for candidate details.
 */
function RequireAdmin({ children }: { children: ReactElement }) {
  const { session } = useAuth();
  const location = useLocation();
  if (session === null || (session.role !== 'ADMIN' && session.role !== 'SUPER_ADMIN')) {
    return (
      <Navigate
        to={`/login?next=${encodeURIComponent(location.pathname)}`}
        replace
      />
    );
  }
  return children;
}

function NotFound() {
  return (
    <Shell>
      <div className="card mx-auto max-w-lg text-center">
        <h1 className="text-2xl font-bold text-ink">Page not found</h1>
        <p className="mt-2 text-sm text-slate-500">
          That route does not exist in this portal. Use the navigation above.
        </p>
      </div>
    </Shell>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/results" element={<PublicResultsPage />} />

      <Route
        path="/candidate"
        element={
          <RequireRole roles={['CANDIDATE']}>
            <CandidateDashboard />
          </RequireRole>
        }
      />
      <Route
        path="/candidate/apply/:recruitmentId"
        element={
          <RequireRole roles={['CANDIDATE']}>
            <ApplyRecruitmentPage />
          </RequireRole>
        }
      />
      <Route
        path="/candidate/applications/:applicationId/centre"
        element={
          <RequireRole roles={['CANDIDATE']}>
            <CentreSelectionPage />
          </RequireRole>
        }
      />

      <Route
        path="/scanner"
        element={
          <RequireRole roles={['SCANNER', 'ADMIN', 'SUPER_ADMIN']}>
            <ScannerPage />
          </RequireRole>
        }
      />

      <Route
        path="/department"
        element={
          <RequireRole roles={['DEPARTMENT', 'ADMIN', 'SUPER_ADMIN']}>
            <DepartmentPage />
          </RequireRole>
        }
      />

      <Route
        path="/admin"
        element={
          <RequireAdmin>
            <AdminLayout />
          </RequireAdmin>
        }
      >
        <Route index element={<AdminWorkflow />} />
        <Route path="recruitments" element={<AdminRecruitments />} />
        <Route path="applications" element={<AdminApplications />} />
        <Route path="examination" element={<AdminExamination />} />
        <Route path="evaluation" element={<AdminEvaluation />} />
        <Route path="notifications" element={<AdminNotifications />} />
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
