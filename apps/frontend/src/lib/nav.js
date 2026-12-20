export const ASK_PATH = "/app/ask";

export const ADMIN_TABS = [
  {
    id: "users",
    label: "Users",
    path: "/app/users",
    permissions: ["users:manage"],
  },
  {
    id: "roles",
    label: "Roles",
    path: "/app/roles",
    permissions: ["roles:manage"],
  },
  {
    id: "departments",
    label: "Departments",
    path: "/app/departments",
    permissions: ["departments:manage", "workspace:manage"],
  },
  {
    id: "analytics",
    label: "Analytics",
    path: "/app/analytics",
    permissions: ["analytics:view"],
  },
  {
    id: "knowledge-gaps",
    label: "Knowledge Gaps",
    path: "/app/knowledge-gaps",
    permissions: ["knowledge_gaps:view", "workspace:manage"],
  },
  {
    id: "knowledge-health",
    label: "Knowledge Health",
    path: "/app/admin?tab=knowledge-health",
    permissions: ["knowledge_gaps:view", "workspace:manage"],
  },
  {
    id: "models",
    label: "Models",
    path: "/app/admin?tab=models",
    permissions: ["workspace:manage"],
  },
  {
    id: "audit",
    label: "Audit Logs",
    path: "/app/audit",
    permissions: ["audit:view"],
  },
  {
    id: "document-access",
    label: "Document Access",
    path: "/app/admin?tab=document-access",
    permissions: ["audit:view"],
  },
  {
    id: "evaluation-candidates",
    label: "Evaluation Candidates",
    path: "/app/evaluation-candidates",
    permissions: ["evaluations:manage", "workspace:manage"],
  },
];

const NAV_ITEMS = [
  {
    label: "Ask",
    path: ASK_PATH,
    section: "Workspace",
    icon: "ask",
    permissions: ["documents:search", "data:query"],
  },
  {
    label: "Prompt Library",
    path: "/app/prompts",
    section: "Workspace",
    icon: "prompts",
    permissions: ["documents:search", "data:query"],
  },
  {
    label: "Documents",
    path: "/app/upload",
    section: "Workspace",
    icon: "documents",
    permissions: [
      "documents:upload",
      "documents:delete",
      "documents:reindex",
      "documents:manage_access",
    ],
  },
  {
    label: "Team Assistants",
    path: "/app/assistants",
    section: "Workspace",
    icon: "prompts",
    permissions: ["documents:search"],
  },
  {
    label: "Compare",
    path: "/app/compare",
    section: "Workspace",
    icon: "compare",
    permissions: ["documents:search"],
  },
  {
    label: "Data Sources",
    path: "/app/data-sources",
    section: "Tools",
    icon: "data-sources",
    permissions: ["data_sources:manage", "workspace:manage"],
  },
  {
    label: "Spreadsheet Query",
    path: "/app/spreadsheet-query",
    section: "Tools",
    icon: "data-sources",
    permissions: ["documents:search", "documents:view_pii"],
    requireAll: true,
  },
  {
    label: "Integrations",
    path: "/app/integrations",
    section: "Tools",
    icon: "integrations",
    permissions: ["drive:connect", "drive:import"],
    hiddenInSidebar: true,
  },
  {
    label: "RAG Playground",
    path: "/app/playground",
    section: "Tools",
    icon: "playground",
    permissions: ["documents:search", "playground:run"],
    requireAll: true,
  },
  {
    label: "Permission Simulator",
    path: "/app/permission-simulator",
    section: "Tools",
    icon: "simulator",
    permissions: ["permissions:simulate_users", "permissions:simulate_roles"],
    requiredPermissions: ["documents:search"],
  },
  {
    label: "Admin Console",
    path: "/app/admin",
    section: "System",
    icon: "admin",
    permissions: [
      "users:manage",
      "roles:manage",
      "departments:manage",
      "workspace:manage",
      "analytics:view",
      "knowledge_gaps:view",
      "evaluations:manage",
      "audit:view",
    ],
  },
  {
    label: "Manage Users",
    path: "/app/users",
    section: "Admin Console",
    permissions: ["users:manage"],
    hiddenInSidebar: true,
  },
  {
    label: "Manage Roles",
    path: "/app/roles",
    section: "Admin Console",
    permissions: ["roles:manage"],
    hiddenInSidebar: true,
  },
  {
    label: "Departments",
    path: "/app/departments",
    section: "Admin Console",
    permissions: ["departments:manage", "workspace:manage"],
    hiddenInSidebar: true,
  },
  {
    label: "Analytics",
    path: "/app/analytics",
    section: "Admin Console",
    permissions: ["analytics:view"],
    hiddenInSidebar: true,
  },
  {
    label: "Knowledge Gaps",
    path: "/app/knowledge-gaps",
    section: "Admin Console",
    permissions: ["knowledge_gaps:view", "workspace:manage"],
    hiddenInSidebar: true,
  },
  {
    label: "Audit Logs",
    path: "/app/audit",
    section: "Admin Console",
    permissions: ["audit:view"],
    hiddenInSidebar: true,
  },
  {
    label: "Evaluation Candidates",
    path: "/app/evaluation-candidates",
    section: "Admin Console",
    permissions: ["evaluations:manage", "workspace:manage"],
    hiddenInSidebar: true,
  },
  {
    label: "Settings",
    path: "/app/settings",
    section: "System",
    icon: "settings",
    permissions: ["workspace:manage"],
  },
  {
    label: "Account",
    path: "/app/account",
    section: "Account",
    icon: "account",
    permissions: [],
    hiddenInSidebar: true,
  },
];

const ORGANIZATION_ONLY_PERMISSIONS = new Set([
  "workspace:manage",
  "data_sources:manage",
  "evaluations:manage",
]);

export function hasPermission(user, permission) {
  if (!user) return false;
  if (user.is_owner) return true;
  if (ORGANIZATION_ONLY_PERMISSIONS.has(permission) && user.role_scope === "department") {
    return false;
  }
  return Boolean(user.permissions?.includes(permission));
}

export function itemPermitted(user, item) {
  const allowed = (permission) => hasPermission(user, permission);
  if (item.requiredPermissions && !item.requiredPermissions.every(allowed)) return false;
  if (!item.permissions?.length) return true;
  return item.requireAll ? item.permissions.every(allowed) : item.permissions.some(allowed);
}

export function navForUser(user) {
  return NAV_ITEMS.filter((item) => itemPermitted(user, item));
}

export function adminTabsForUser(user) {
  return ADMIN_TABS.filter((tab) => itemPermitted(user, tab));
}
