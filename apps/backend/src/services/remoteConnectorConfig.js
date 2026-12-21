const { encryptToken, decryptToken } = require('../utils/integrationSecurity');

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const notionId = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const email = /^[^\s:@]+@[^\s@]+\.[^\s@]+$/;
const opaqueId = /^[a-z0-9][a-z0-9_!.-]{0,249}$/i;
const fields = Object.freeze({
  jira: { inputs: { cloud_id: uuid, project_key: /^[a-z][a-z0-9_]{1,39}$/i }, secrets: ['email', 'api_token'] },
  confluence: { inputs: { cloud_id: uuid, space_id: /^\d{1,24}$/ }, secrets: ['email', 'api_token'] },
  notion: { inputs: { page_id: notionId }, secrets: ['token'] },
  slack: { inputs: { channel_id: /^[CG][A-Z0-9]{2,30}$/ }, secrets: ['token'] },
  sharepoint: {
    inputs: { tenant_id: uuid, client_id: uuid, drive_id: opaqueId, folder_id: opaqueId,
      download_host: /^[a-z0-9][a-z0-9-]{0,62}\.(?:sharepoint\.com|files\.1drv\.com)$/i },
    secrets: ['client_secret'],
  },
  dropbox: { inputs: { folder_path: /^(?:\/[^/\p{Cc}]+)*$/u }, secrets: ['app_key', 'app_secret', 'refresh_token'] },
});

function remoteKind(kind) {
  return typeof kind === 'string' && Object.hasOwn(fields, kind);
}

function remoteCredentials(kind, values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
  const credentials = {};
  for (const key of fields[kind].secrets) {
    const value = values[key];
    if (typeof value !== 'string' || !value.trim() || value.length > 4096 || /\p{Cc}/u.test(value)) return null;
    credentials[key] = value.trim();
  }
  if (credentials.email && (credentials.email.length > 254 || !email.test(credentials.email))) return null;
  if (kind === 'slack' && !/^xoxb-[a-z0-9-]+$/i.test(credentials.token)) return null;
  return credentials;
}

function remoteScope(kind, values) {
  const input = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
  const result = {};
  for (const [key, pattern] of Object.entries(fields[kind].inputs)) {
    const value = key === 'folder_path' ? input[key] ?? '' : key === 'folder_id' ? input[key] || 'root' : input[key];
    if (typeof value !== 'string' || value.length > 500 || !pattern.test(value)) return null;
    result[key] = key === 'download_host' ? value.toLowerCase() : value;
  }
  if (kind === 'slack') {
    const limit = input.message_limit ?? 15;
    if (![15, 100, 500].includes(limit)) return null;
    result.message_limit = limit;
  }
  return result;
}

function sealCredentials(kind, source, credentials) {
  return encryptToken(JSON.stringify({ kind, workspace_id: source.workspace_id, org_id: source.org_id, credentials }));
}

function openCredentials(source) {
  const value = JSON.parse(decryptToken(source.configuration.credential));
  if (value.kind !== source.kind || value.workspace_id !== source.workspace_id || value.org_id !== source.org_id) {
    throw new Error('Connector credential scope is invalid');
  }
  const credentials = remoteCredentials(source.kind, value.credentials);
  if (!credentials) throw new Error('Connector credentials are invalid');
  return credentials;
}

module.exports = { remoteKind, remoteCredentials, remoteScope, sealCredentials, openCredentials };
