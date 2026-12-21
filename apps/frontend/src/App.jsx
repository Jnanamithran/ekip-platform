import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";

import { AuthProvider, useAuth } from "./lib/AuthContext";
import { ASK_PATH, isAdminArea, navForUser } from "./lib/nav";

import DashboardLayout from "./layouts/DashboardLayout";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import Ask from "./pages/Ask";
import RagPlayground from "./pages/RagPlayground";
import PermissionSimulator from "./pages/PermissionSimulator";
import Upload from "./pages/Upload";
import WorkspaceSettings from "./pages/WorkspaceSettings";
import DataSources from "./pages/DataSources";
import Integrations from "./pages/Integrations";
import SourceConnectors from "./pages/SourceConnectors";
import AccountSettings from "./pages/AccountSettings";
import PromptLibrary from "./pages/PromptLibrary";
import TeamAssistants from "./pages/TeamAssistants";
import CompareFiles from "./pages/CompareFiles";
import SpreadsheetQuery from "./pages/SpreadsheetQuery";
import AdminConsole from "./pages/AdminConsole";

function RequireAuth({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted">
        Loading workspace…
      </div>
    );
  }

  return user ? children : <Navigate to="/login" replace />;
}

function RequirePermission({ path, children }) {
  const { user, bootstrap } = useAuth();
  const navigation = navForUser(user);

  const allowed = navigation.some((item) => item.path === path) &&
    (!isAdminArea(path) || bootstrap?.capabilities.canAccessAdmin !== false);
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
        <Route index element={<Navigate to="ask" replace />} />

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
          path="assistants"
          element={
            <RequirePermission path="/app/assistants">
              <TeamAssistants />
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
        <Route
          path="spreadsheet-query"
          element={
            <RequirePermission path="/app/spreadsheet-query">
              <SpreadsheetQuery />
            </RequirePermission>
          }
        />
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
          path="admin"
          element={
            <RequirePermission path="/app/admin">
              <AdminConsole />
            </RequirePermission>
          }
        />

        <Route
          path="users"
          element={
            <RequirePermission path="/app/users">
              <AdminConsole defaultTab="users" />
            </RequirePermission>
          }
        />

        <Route
          path="roles"
          element={
            <RequirePermission path="/app/roles">
              <AdminConsole defaultTab="roles" />
            </RequirePermission>
          }
        />

        <Route
          path="departments"
          element={
            <RequirePermission path="/app/departments">
              <AdminConsole defaultTab="departments" />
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
              <AdminConsole defaultTab="analytics" />
            </RequirePermission>
          }
        />

        <Route
          path="knowledge-gaps"
          element={
            <RequirePermission path="/app/knowledge-gaps">
              <AdminConsole defaultTab="knowledge-gaps" />
            </RequirePermission>
          }
        />

        <Route
          path="audit"
          element={
            <RequirePermission path="/app/audit">
              <AdminConsole defaultTab="audit" />
            </RequirePermission>
          }
        />

        <Route
          path="evaluation-candidates"
          element={
            <RequirePermission path="/app/evaluation-candidates">
              <AdminConsole defaultTab="evaluation-candidates" />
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
          path="source-connectors"
          element={
            <RequirePermission path="/app/source-connectors">
              <SourceConnectors />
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
