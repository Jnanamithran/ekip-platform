export const ASK_PATH = "/app/ask";

const NAV_ITEMS = [
  {
    label: "Ask",
    path: ASK_PATH,
    section: "main",
    icon: "message",
    permissions: ["documents:search", "data:query"],
  },
  {
    label: "Prompt Library",
    path: "/app/prompts",
    section: "main",
    icon: "clipboard",
    permissions: ["documents:search", "data:query"],
  },
  {
    label: "RAG Playground",
    path: "/app/playground",
    section: "advanced",
    icon: "flask",
    permissions: ["documents:search", "playground:run"],
    requireAll: true,
  },
  {
    label: "Permission Simulator",
    path: "/app/permission-simulator",
    section: "advanced",
    icon: "shieldCheck",
    permissions: ["permissions:simulate_users", "permissions:simulate_roles"],
    requiredPermissions: ["documents:search"],
  },
  {
    label: "Documents",
    path: "/app/upload",
    section: "main",
    icon: "folder",
    permissions: ["documents:upload", "documents:delete", "documents:reindex", "documents:manage_access"],
  },
  {
    label: "Compare documents",
    path: "/app/compare",
    section: "main",
    icon: "folder",
    permissions: ["documents:search"],
  },
  {
    label: "Manage Users",
    path: "/app/users",
    section: "admin",
    icon: "users",
    permissions: ["users:manage"],
  },
  {
    label: "Manage Roles",
    path: "/app/roles",
    section: "admin",
    icon: "shield",
    permissions: ["roles:manage"],
  },
  {
    label: "Departments",
    path: "/app/departments",
    section: "settings",
    icon: "departments",
    permissions: ["departments:manage", "workspace:manage"],
  },
  {
    label: "Data Sources",
    path: "/app/data-sources",
    section: "main",
    icon: "database",
    permissions: ["workspace:manage"],
  },
  {
    label: "Integrations",
    path: "/app/integrations",
    section: "main",
    icon: "plug",
    permissions: ["drive:connect", "drive:import"],
  },
  {
    label: "Workspace Settings",
    path: "/app/settings",
    section: "settings",
    icon: "settings",
    permissions: ["workspace:manage"],
  },
  {
    label: "Analytics",
    path: "/app/analytics",
    section: "admin",
    icon: "chart",
    permissions: ["analytics:view"],
  },
  {
    label: "Knowledge Gaps",
    path: "/app/knowledge-gaps",
    section: "admin",
    icon: "search",
    permissions: ["workspace:manage"],
  },
  {
    label: "Audit Logs",
    path: "/app/audit",
    section: "admin",
    icon: "clipboard",
    permissions: ["audit:view"],
  },
  {
    label: "Evaluation Candidates",
    path: "/app/evaluation-candidates",
    section: "admin",
    icon: "flask",
    permissions: ["workspace:manage"],
  },
  {
    label: "Account",
    path: "/app/account",
    section: "settings",
    icon: "account",
    permissions: [],
  },
];

export function hasPermission(user, permission) {
  return Boolean(user?.is_owner || user?.permissions?.includes(permission));
}

export function navForUser(user) {
  return NAV_ITEMS.filter((item) => {
    const allowed = (permission) => hasPermission(user, permission);
    if (item.requiredPermissions && !item.requiredPermissions.every(allowed)) return false;
    if (!item.permissions.length) return true;
    return item.requireAll ? item.permissions.every(allowed) : item.permissions.some(allowed);
  });
}
