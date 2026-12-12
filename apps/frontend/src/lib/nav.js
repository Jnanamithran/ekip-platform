export const ASK_PATH = "/app/ask";

export const NAV_ITEMS = [
  {
    label: "Ask",
    path: ASK_PATH,
    permissions: ["documents:search", "data:query"],
  },
  {
    label: "RAG Playground",
    path: "/app/playground",
    permissions: ["documents:search", "playground:run"],
    requireAll: true,
  },
  {
    label: "Permission Simulator",
    path: "/app/permission-simulator",
    permissions: ["permissions:simulate_users", "permissions:simulate_roles"],
    requiredPermissions: ["documents:search"],
  },
  {
    label: "Documents",
    path: "/app/upload",
    permissions: ["documents:upload", "documents:delete", "documents:reindex", "documents:manage_access"],
  },
  {
    label: "Manage Users",
    path: "/app/users",
    permissions: ["users:manage"],
  },
  {
    label: "Manage Roles",
    path: "/app/roles",
    permissions: ["roles:manage"],
  },
  {
    label: "Departments",
    path: "/app/departments",
    permissions: ["departments:manage", "workspace:manage"],
  },
  {
    label: "Integrations",
    path: "/app/integrations",
    permissions: ["drive:connect", "drive:import"],
  },
  {
    label: "Workspace Settings",
    path: "/app/settings",
    permissions: ["workspace:manage"],
  },
  {
    label: "Data Sources",
    path: "/app/data-sources",
    permissions: ["workspace:manage"],
  },
  {
    label: "Analytics",
    path: "/app/analytics",
    permissions: ["analytics:view"],
  },
  {
    label: "Audit Log",
    path: "/app/audit",
    permissions: ["audit:view"],
  },
  {
    label: "Account",
    path: "/app/account",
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
