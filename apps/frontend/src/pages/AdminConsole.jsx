import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { adminTabsForUser } from "../lib/nav";
import PageTransition from "../components/motion/PageTransition";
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
import ModelRegistry from "./ModelRegistry";
import ApiKeys from "./ApiKeys";
import SsoSettings from "./SsoSettings";
import QueryHistory from "./QueryHistory";

const TAB_DESCRIPTIONS = {
  users: "Manage workspace members, departments, role assignments, and password resets.",
  roles: "Configure organization-wide or department-scoped roles and permission hierarchy.",
  departments: "Organize teams and department boundaries across your workspace.",
  analytics: "Review 7-day search activity, unanswered rates, and average question latency.",
  "query-history": "Review workspace Ask queries, feedback ratings, and export reports.",
  "knowledge-gaps": "Clustered unanswered questions from the last 90 days.",
  "knowledge-health": "Monitor stale editions, duplicate content, and recorded conflicts.",
  models: "Manage approved Ollama and external LLM providers and evaluation reports.",
  "api-keys": "Issue personal API keys and manage or revoke active workspace keys.",
  sso: "Owner-only SSO and SCIM connection viewer and configuration generator.",
  audit: "Browse and export the append-only organization compliance log.",
  "document-access": "Audit document role grants, stale access, and vector index drift.",
  "evaluation-candidates": "Review opted-in feedback and export synthetic evaluation fixtures.",
};

export default function AdminConsole({ defaultTab }) {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const availableTabs = useMemo(() => adminTabsForUser(user), [user]);

  const requestedTab = searchParams.get("tab") || defaultTab;
  const activeEntry = availableTabs.find((t) => t.id === requestedTab) || availableTabs[0];
  const activeTab = activeEntry?.id || "";

  return (
    <PageTransition className="page-stack max-w-6xl">
      <div className="page-heading border-b border-line pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {activeEntry?.group && (
            <span className="rounded-md border border-line bg-rail px-2 py-0.5 text-[11px] font-medium text-muted">
              {activeEntry.group}
            </span>
          )}
        </div>
        <h1 data-admin-guide="heading" className="text-2xl font-semibold tracking-tight text-content">
          {activeEntry?.label || "Admin Panel"}
        </h1>
        {TAB_DESCRIPTIONS[activeTab] && (
          <p className="text-sm text-secondary">{TAB_DESCRIPTIONS[activeTab]}</p>
        )}
      </div>

      {availableTabs.length > 0 ? (
        <>
          {availableTabs.some((tab) => tab.id === "audit") && user.role_scope !== "department" && <AnomalyAlerts />}

          <div className="min-w-0 pt-1" data-admin-guide="content">
            {activeTab === "users" && <ManageUsers embedded />}
            {activeTab === "roles" && <RoleManagement embedded />}
            {activeTab === "departments" && <DepartmentEdit embedded />}
            {activeTab === "analytics" && <Analytics embedded />}
            {activeTab === "query-history" && <QueryHistory />}
            {activeTab === "knowledge-gaps" && <KnowledgeGaps embedded />}
            {activeTab === "knowledge-health" && <KnowledgeHealth />}
            {activeTab === "audit" && <AuditLog embedded />}
            {activeTab === "document-access" && <DocumentAccessAudit />}
            {activeTab === "models" && <ModelRegistry />}
            {activeTab === "api-keys" && <ApiKeys />}
            {activeTab === "sso" && <SsoSettings />}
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
