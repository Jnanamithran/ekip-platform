import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  BarChart3,
  Building2,
  ClipboardCheck,
  ScrollText,
  SearchX,
  Shield,
  Users,
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { adminTabsForUser } from "../lib/nav";
import PageTransition from "../components/motion/PageTransition";
import Tabs from "../components/ui/Tabs";
import AnomalyAlerts from "../components/dashboard/AnomalyAlerts";
import StatusBanner from "../components/ui/StatusBanner";
import ManageUsers from "./ManageUsers";
import RoleManagement from "./RoleManagement";
import DepartmentEdit from "./DepartmentEdit";
import Analytics from "./Analytics";
import KnowledgeGaps from "./KnowledgeGaps";
import KnowledgeHealth from "./KnowledgeHealth";
import AuditLog from "./AuditLog";
import EvaluationCandidates from "./EvaluationCandidates";
import DocumentAccessAudit from "./DocumentAccessAudit";
import Models from "./Models";

const TAB_ICONS = {
  users: Users,
  roles: Shield,
  departments: Building2,
  analytics: BarChart3,
  "knowledge-gaps": SearchX,
  "knowledge-health": ClipboardCheck,
  audit: ScrollText,
  "document-access": Shield,
  models: BarChart3,
  "evaluation-candidates": ClipboardCheck,
};

export default function AdminConsole({ defaultTab }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const availableTabs = useMemo(
    () =>
      adminTabsForUser(user).map((tab) => ({
        ...tab,
        icon: TAB_ICONS[tab.id],
      })),
    [user]
  );

  const requestedTab = searchParams.get("tab") || defaultTab;
  const activeTab =
    availableTabs.find((t) => t.id === requestedTab)?.id || availableTabs[0]?.id || "";

  function handleTabChange(nextId) {
    if (defaultTab) {
      navigate(`/app/admin?tab=${encodeURIComponent(nextId)}`);
    } else {
      setSearchParams({ tab: nextId }, { replace: true });
    }
  }

  return (
    <PageTransition className="page-stack max-w-6xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Admin Console</h1>
        <p className="text-sm text-secondary">
          Manage users, roles, departments, analytics, knowledge gaps, audit trails, and evaluation review.
        </p>
      </div>

      {availableTabs.length > 0 ? (
        <>
          {availableTabs.some((tab) => tab.id === "audit") && user.role_scope !== "department" && <AnomalyAlerts />}
          <Tabs
            tabs={availableTabs}
            active={activeTab}
            onChange={handleTabChange}
            ariaLabel="Admin Console sections"
          />

          <div className="min-w-0 pt-1">
            {activeTab === "users" && <ManageUsers embedded />}
            {activeTab === "roles" && <RoleManagement embedded />}
            {activeTab === "departments" && <DepartmentEdit embedded />}
            {activeTab === "analytics" && <Analytics embedded />}
            {activeTab === "knowledge-gaps" && <KnowledgeGaps embedded />}
            {activeTab === "knowledge-health" && <KnowledgeHealth />}
            {activeTab === "audit" && <AuditLog embedded />}
            {activeTab === "document-access" && <DocumentAccessAudit />}
            {activeTab === "models" && <Models />}
            {activeTab === "evaluation-candidates" && <EvaluationCandidates embedded />}
          </div>
        </>
      ) : (
        <StatusBanner
          tone="info"
          message="You do not have permission to access any Admin Console modules."
        />
      )}
    </PageTransition>
  );
}
