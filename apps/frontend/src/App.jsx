import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";

import { AuthProvider, useAuth } from "./lib/AuthContext";
import { ASK_PATH, navForUser } from "./lib/nav";

import DashboardLayout from "./layouts/DashboardLayout";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import Ask from "./pages/Ask";
import RagPlayground from "./pages/RagPlayground";
import PermissionSimulator from "./pages/PermissionSimulator";
import Upload from "./pages/Upload";
import ManageUsers from "./pages/ManageUsers";
import WorkspaceSettings from "./pages/WorkspaceSettings";
import DataSources from "./pages/DataSources";
import Integrations from "./pages/Integrations";
import RoleManagement from "./pages/RoleManagement";
import DepartmentEdit from "./pages/DepartmentEdit";
import AccountSettings from "./pages/AccountSettings";
import Analytics from "./pages/Analytics";
import AuditLog from "./pages/AuditLog";
import EvaluationCandidates from "./pages/EvaluationCandidates";
import KnowledgeGaps from "./pages/KnowledgeGaps";
import PromptLibrary from "./pages/PromptLibrary";
import CompareFiles from "./pages/CompareFiles";

function RequireAuth({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="p-8 text-sm text-muted">Loading…</div>;
  }

  return user ? children : <Navigate to="/login" replace />;
}

function RequirePermission({ path, children }) {
  const { user } = useAuth();
  const navigation = navForUser(user);

  const allowed = navigation.some((item) => item.path === path);
  const fallback = navigation[0]?.path || "/app/account";

  return allowed ? children : <Navigate to={fallback} replace />;
}

function IntegrationsRedirect() {
  const { search } = useLocation();

  return <Navigate to={`/app/integrations${search}`} replace />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />

      <Route
        path="/app"
        element={
          <RequireAuth>
            <DashboardLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="account" replace />} />

        <Route
          path="account"
          element={
            <RequirePermission path="/app/account">
              <AccountSettings />
            </RequirePermission>
          }
        />

        <Route
          path={ASK_PATH}
          element={
            <RequirePermission path={ASK_PATH}>
              <Ask />
            </RequirePermission>
          }
        />

        <Route
          path="prompts"
          element={
            <RequirePermission path="/app/prompts">
              <PromptLibrary />
            </RequirePermission>
          }
        />

        <Route
          path="compare"
          element={
            <RequirePermission path="/app/compare">
              <CompareFiles />
            </RequirePermission>
          }
        />

        <Route path="search" element={<Navigate to={ASK_PATH} replace />} />
        <Route path="query-data" element={<Navigate to={ASK_PATH} replace />} />

        <Route
          path="playground"
          element={
            <RequirePermission path="/app/playground">
              <RagPlayground />
            </RequirePermission>
          }
        />

        <Route
          path="permission-simulator"
          element={
            <RequirePermission path="/app/permission-simulator">
              <PermissionSimulator />
            </RequirePermission>
          }
        />

        <Route
          path="upload"
          element={
            <RequirePermission path="/app/upload">
              <Upload />
            </RequirePermission>
          }
        />

        <Route
          path="users"
          element={
            <RequirePermission path="/app/users">
              <ManageUsers />
            </RequirePermission>
          }
        />

        <Route
          path="roles"
          element={
            <RequirePermission path="/app/roles">
              <RoleManagement />
            </RequirePermission>
          }
        />

        <Route
          path="departments"
          element={
            <RequirePermission path="/app/departments">
              <DepartmentEdit />
            </RequirePermission>
          }
        />

        <Route
          path="department-edit"
          element={<Navigate to="/app/departments" replace />}
        />

        <Route
          path="analytics"
          element={
            <RequirePermission path="/app/analytics">
              <Analytics />
            </RequirePermission>
          }
        />

        <Route
          path="knowledge-gaps"
          element={
            <RequirePermission path="/app/knowledge-gaps">
              <KnowledgeGaps />
            </RequirePermission>
          }
        />

        <Route
          path="settings"
          element={
            <RequirePermission path="/app/settings">
              <WorkspaceSettings />
            </RequirePermission>
          }
        />

        <Route
          path="data-sources"
          element={
            <RequirePermission path="/app/data-sources">
              <DataSources />
            </RequirePermission>
          }
        />

        <Route
          path="audit"
          element={
            <RequirePermission path="/app/audit">
              <AuditLog />
            </RequirePermission>
          }
        />

        <Route
          path="evaluation-candidates"
          element={
            <RequirePermission path="/app/evaluation-candidates">
              <EvaluationCandidates />
            </RequirePermission>
          }
        />

        <Route
          path="integrations"
          element={
            <RequirePermission path="/app/integrations">
              <Integrations />
            </RequirePermission>
          }
        />
      </Route>

      <Route path="/integrations" element={<IntegrationsRedirect />} />

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
