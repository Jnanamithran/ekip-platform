const SIMULATE_ROLES = 'permissions:simulate_roles';
const SIMULATE_USERS = 'permissions:simulate_users';
const ROLE_LIST_PERMISSIONS = Object.freeze([
  'roles:manage',
  'documents:manage_access',
  'users:manage',
  'workspace:manage',
]);

const PERMISSIONS = Object.freeze([
  'data:query',
  'data_sources:manage',
  'documents:search',
  'documents:upload',
  'documents:delete',
  'documents:reindex',
  'documents:manage_access',
  'documents:view_pii',
  SIMULATE_ROLES,
  SIMULATE_USERS,
  'evaluations:manage',
  'drive:connect',
  'drive:import',
  'users:manage',
  'roles:manage',
  'departments:manage',
  'prompts:manage_team',
  'workspace:manage',
  'analytics:view',
  'knowledge_gaps:view',
]);

// PERMISSIONS is the allowlist for custom roles. Audit access is reserved for owners.
const OWNER_PERMISSIONS = Object.freeze([...PERMISSIONS, 'audit:view']);

module.exports = { PERMISSIONS, OWNER_PERMISSIONS, SIMULATE_ROLES, SIMULATE_USERS, ROLE_LIST_PERMISSIONS };
