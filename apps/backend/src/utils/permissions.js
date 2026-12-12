const PLAYGROUND_RUN = 'playground:run';
const SIMULATE_ROLES = 'permissions:simulate_roles';
const SIMULATE_USERS = 'permissions:simulate_users';

const PERMISSIONS = Object.freeze([
  'data:query',
  'documents:search',
  'documents:upload',
  'documents:delete',
  'documents:reindex',
  'documents:manage_access',
  PLAYGROUND_RUN,
  SIMULATE_ROLES,
  SIMULATE_USERS,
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

module.exports = { PERMISSIONS, OWNER_PERMISSIONS, PLAYGROUND_RUN, SIMULATE_ROLES, SIMULATE_USERS };
