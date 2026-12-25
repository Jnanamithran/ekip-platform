const HASH_SUFFIX_RE = /\s+\([a-f0-9]{10}(?:[a-f0-9]{10})?\)(?=(\.[^./\\]+)?$)/i;
const CONNECTOR_PREFIX_RE = /^Connector\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SOURCE_LABELS = Object.freeze({
  upload: "Uploaded",
  drive: "Google Drive",
  dropbox: "Dropbox",
  sharepoint: "SharePoint",
  confluence: "Confluence",
  notion: "Notion",
  slack: "Slack",
  jira: "Jira",
  github: "GitHub",
  folder: "Mounted folder",
  unknown: "Unknown",
});

export function sourceLabel(kind) {
  return SOURCE_LABELS[kind] || (kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Unknown");
}

export function stripHashSuffix(name) {
  if (typeof name !== "string") return "";
  return name.replace(HASH_SUFFIX_RE, "");
}

export function displayFolderPath(relativePath, { sourceName, sourceKind } = {}) {
  if (typeof relativePath !== "string" || !relativePath) return "";
  const parts = relativePath.split("/").map((segment, index) => {
    if (index === 0 && CONNECTOR_PREFIX_RE.test(segment)) {
      if (sourceName) return `${sourceName} · ${sourceLabel(sourceKind)}`;
      return sourceKind ? sourceLabel(sourceKind) : "Removed connector";
    }
    return stripHashSuffix(segment);
  });
  return parts.join(" / ");
}
