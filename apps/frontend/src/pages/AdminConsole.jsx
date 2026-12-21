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
import DocumentSets from "./DocumentSets";
import SlackBots from "./SlackBots";
import AgentActions from "./AgentActions";
import SearchSettings from "./SearchSettings";
import DocumentProcessing from "./DocumentProcessing";
import ApiKeys from "./ApiKeys";
import TokenRateLimits from "./TokenRateLimits";
import QueryHistory from "./QueryHistory";

const TAB_DESCRIPTIONS = {
  users: "Manage workspace members, departments, role assignments, and password resets.",
  roles: "Configure organization-wide or department-scoped roles and permission hierarchy.",
  departments: "Organize teams and department boundaries across your workspace.",
  analytics: "Track 7-day search activity, retrieval traces, latency, and token usage.",
  "query-history": "Review workspace Ask queries, feedback ratings, and export reports.",
  "knowledge-gaps": "Clustered unanswered questions from the last 90 days.",
  "knowledge-health": "Monitor stale editions, duplicate content, and recorded conflicts.",
  models: "Manage approved Ollama and external LLM providers and evaluation reports.",
  "search-settings": "Configure default hybrid search, reranking, and caching parameters.",
  "document-processing": "Configure chunking strategy, OCR thresholds, and visual routing defaults.",
  "document-sets": "Group authorized documents into reusable sets across folders.",
  "slack-bots": "Configure encrypted Slack bot connections and default channel assistants.",
  actions: "Define external HTTP actions available to custom agents.",
  "api-keys": "Issue personal API keys and manage or revoke active workspace keys.",
  "token-rate-limits": "Set global and role-scoped token and query budgets.",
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
            {activeTab === "search-settings" && <SearchSettings />}
            {activeTab === "document-processing" && <DocumentProcessing />}
            {activeTab === "document-sets" && <DocumentSets />}
            {activeTab === "slack-bots" && <SlackBots />}
            {activeTab === "actions" && <AgentActions />}
            {activeTab === "api-keys" && <ApiKeys />}
            {activeTab === "token-rate-limits" && <TokenRateLimits />}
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
