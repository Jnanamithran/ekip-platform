const PERMISSIONS = Object.freeze([
  'data:query',
  'documents:search',
  'documents:upload',
  'documents:delete',
  'documents:reindex',
  'documents:manage_access',
  'drive:connect',
  'drive:import',
  'users:manage',
  'roles:manage',
  'departments:manage',
  'workspace:manage',
  'analytics:view',
]);

// PERMISSIONS is the allowlist for custom roles. Audit access is reserved for owners.
const OWNER_PERMISSIONS = Object.freeze([...PERMISSIONS, 'audit:view']);

module.exports = { PERMISSIONS, OWNER_PERMISSIONS };
