const actionLabels = {
  "admin.password_reset": "Password reset by admin",
  "auth.logout": "Signed out",
  "auth.password_change": "Password changed",
  "data_source.activate": "Data source activated",
  "data_source.deactivate": "Data source disabled",
  "data_source.delete": "Data source deleted",
  "data_source.policy.update": "Data source access updated",
  "department.create": "Department created",
  "department.delete": "Department deleted",
  "department.update": "Department updated",
  "document.access.update": "Document access updated",
  "document.delete": "Document deleted",
  "document.folder.delete": "Document folder deleted",
  "document.folder_access.update": "Folder access updated",
  "document.page_image": "Document page image viewed",
  "document.preview": "Document preview opened",
  "document.reindex": "Document reindexed",
  "document.supersession.update": "Document supersession updated",
  "document.upload": "Document uploaded",
  "document.view": "Document viewed",
  "drive.connect": "Google Drive connected",
  "drive.disconnect": "Google Drive disconnected",
  "drive.import": "Document imported from Google Drive",
  "login.failure": "Sign-in failed",
  "login.lockout": "Sign-in blocked",
  "login.success": "Signed in",
  "role.create": "Role created",
  "role.delete": "Role deleted",
  "role.update": "Role updated",
  "role.reorder": "Role reordered",
  "role.assign": "Role assigned",
  search: "Search performed",
  "sql.query": "SQL query run",
  "user.access.update": "User access updated",
  "user.create": "User created",
  "user.deactivate": "User deactivated",
  "user.reactivate": "User reactivated",
  "user.update": "User updated",
};

const resourceLabels = {
  data_source: "Data source",
  department: "Department",
  document: "Document",
  document_folder: "Document folder",
  integration: "Integration",
  query: "Query",
  role: "Role",
  search: "Search request",
  user: "User account",
  workspace: "Workspace",
};

const statusLabels = { success: "Succeeded", failure: "Failed", lockout: "Blocked" };

function labelFor(labels, code) {
  if (!code) return "—";
  if (Object.hasOwn(labels, code)) return labels[code];
  const words = code.replace(/[._-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const sortedOptions = (labels) => Object.entries(labels).sort((a, b) => a[1].localeCompare(b[1]));
export const auditActions = sortedOptions(actionLabels);
export const auditResourceTypes = sortedOptions(resourceLabels);
export const auditActionLabel = (action) => labelFor(actionLabels, action);
export const auditResourceTypeLabel = (type) => labelFor(resourceLabels, type);
export const auditStatusLabel = (status) => labelFor(statusLabels, status);
export const auditActorLabel = (row) => row.actor_email || (row.actor_id ? "Unknown user" : "System");

const clients = [
  [/\bEdg(?:e|A|iOS)?\//, "Microsoft Edge"],
  [/\b(?:OPR|OPiOS|Opera)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
  [/\bcurl\//, "curl"],
  [/\bPostmanRuntime\//, "Postman"],
];
const systems = [
  [/Windows/i, "Windows"],
  [/Android/i, "Android"],
  [/iPhone|iPad|iPod/i, "iOS"],
  [/Macintosh|Mac OS X/i, "macOS"],
  [/CrOS/i, "ChromeOS"],
  [/Linux/i, "Linux"],
];

export function auditClientLabel(userAgent) {
  if (!userAgent) return "Unavailable";
  const client = clients.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = systems.find(([pattern]) => pattern.test(userAgent))?.[1];
  if (client && system) return `${client} on ${system}`;
  return client || system || "Unknown client";
}
