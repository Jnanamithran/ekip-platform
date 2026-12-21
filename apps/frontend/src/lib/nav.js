export const ASK_PATH = "/app/ask";

export const ADMIN_TABS = [
  {
    id: "models",
    label: "Models",
    path: "/app/admin?tab=models",
    group: "Configuration",
    permissions: ["workspace:manage"],
  },
  {
    id: "search-settings",
    label: "Search Settings",
    path: "/app/admin?tab=search-settings",
    group: "Configuration",
    permissions: ["workspace:manage"],
  },
  {
    id: "document-processing",
    label: "Document Processing",
    path: "/app/admin?tab=document-processing",
    group: "Configuration",
    permissions: ["workspace:manage"],
  },
  {
    id: "users",
    label: "Users",
    path: "/app/users",
    group: "User Management",
    permissions: ["users:manage"],
  },
  {
    id: "departments",
    label: "Departments",
    path: "/app/departments",
    group: "User Management",
    permissions: ["departments:manage", "workspace:manage"],
  },
  {
    id: "roles",
    label: "Roles",
    path: "/app/roles",
    group: "User Management",
    permissions: ["roles:manage"],
  },
  {
    id: "api-keys",
    label: "API Keys",
    path: "/app/admin?tab=api-keys",
    group: "User Management",
    permissions: ["workspace:manage"],
  },
  {
    id: "analytics",
    label: "Usage Statistics",
    path: "/app/analytics",
    group: "Performance",
    permissions: ["analytics:view"],
  },
  {
    id: "query-history",
    label: "Query History",
    path: "/app/admin?tab=query-history",
    group: "Performance",
    permissions: ["analytics:view", "audit:view", "workspace:manage"],
  },
  {
    id: "knowledge-gaps",
    label: "Knowledge Gaps",
    path: "/app/knowledge-gaps",
    group: "Performance",
    permissions: ["knowledge_gaps:view", "workspace:manage"],
  },
  {
    id: "knowledge-health",
    label: "Knowledge Health",
    path: "/app/admin?tab=knowledge-health",
    group: "Performance",
    permissions: ["knowledge_gaps:view", "workspace:manage"],
  },
  {
    id: "audit",
    label: "Audit Logs",
    path: "/app/audit",
    group: "Performance",
    permissions: ["audit:view"],
  },
  {
    id: "document-access",
    label: "Document Access",
    path: "/app/admin?tab=document-access",
    group: "Performance",
    permissions: ["audit:view"],
  },
  {
    id: "evaluation-candidates",
    label: "Evaluation Candidates",
    path: "/app/evaluation-candidates",
    group: "Performance",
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
    label: "Source Connectors",
    path: "/app/source-connectors",
    section: "Tools",
    icon: "integrations",
    permissions: ["workspace:manage"],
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
    label: "Admin Panel",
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
      "data_sources:manage",
      "documents:reindex",
      "documents:manage_access",
      "documents:delete",
      "playground:run",
      "permissions:simulate_users",
      "permissions:simulate_roles",
      "drive:connect",
      "drive:import",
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

const adminPaths = ["/app/upload", "/app/data-sources", "/app/source-connectors", "/app/integrations",
  "/app/permission-simulator", "/app/settings"];

const ADMIN_GROUP_ORDER = [
  "Connectors",
  "Documents & Tools",
  "Configuration",
  "User Management",
  "Performance",
];

const ADMIN_PATH_GROUPS = {
  "/app/source-connectors": "Connectors",
  "/app/integrations": "Connectors",
  "/app/data-sources": "Connectors",
  "/app/upload": "Documents & Tools",
  "/app/permission-simulator": "Documents & Tools",
  "/app/settings": "Configuration",
};

export function adminNavigationForUser(user) {
  const items = navForUser(user).filter((item) => adminPaths.includes(item.path));
  const hasSourceConnectors = items.some((item) => item.path === "/app/source-connectors");
  const connectorEntries = hasSourceConnectors
    ? [
      { id: "existing-connectors", label: "Existing Connectors", path: "/app/source-connectors?view=configured", icon: "existing-connectors", group: "Connectors" },
      { id: "add-connector", label: "Add Connector", path: "/app/source-connectors", icon: "add-connector", group: "Connectors" },
    ]
    : [];
  const agentEntries = hasPermission(user, "documents:search")
    ? [{ id: "agents", label: "Agents", path: "/app/assistants", icon: "agents", group: "Documents & Tools" }]
    : [];
  return [
    ...connectorEntries,
    ...items
      .filter((item) => item.path !== "/app/source-connectors" && !(hasSourceConnectors && item.path === "/app/integrations"))
      .map((item) => ({ ...item, group: ADMIN_PATH_GROUPS[item.path] || "Configuration" })),
    ...agentEntries,
    ...adminTabsForUser(user).map((tab) => ({ ...tab, path: "/app/admin?tab=" + tab.id })),
  ];
}

export function adminNavigationGroupsForUser(user) {
  const all = adminNavigationForUser(user);
  return ADMIN_GROUP_ORDER
    .map((title) => ({ title, items: all.filter((item) => item.group === title) }))
    .filter((group) => group.items.length > 0);
}

export function isAdminArea(pathname) {
  return pathname === "/app/admin" || adminPaths.includes(pathname) || ADMIN_TABS.some((tab) => tab.path === pathname);
}
