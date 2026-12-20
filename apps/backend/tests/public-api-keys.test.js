const { createKey, resolveApiKey } = require('../src/services/publicApiKeys');

const user = {
  id: 'reader', active: true, department_id: 'ops', role_id: 'reader-role',
  department: {
    name: 'Operations', workspace_id: 'workspace',
    workspace: { org_id: 'org', organization: { owner_user_id: 'owner' } },
  },
  role: { name: 'Reader', org_id: 'org', scope: 'organization', permissions: ['documents:search'] },
};

function store(changes = {}) {
  const apiKey = createKey();
  const row = {
    id: 'key', user, org_id: 'org', workspace_id: 'workspace', role_id: 'reader-role', is_owner: false,
    expires_at: new Date(Date.now() + 60000), revoked_at: null, ...changes,
  };
  const findUnique = jest.fn().mockResolvedValue(row);
  return { apiKey, db: { publicApiKey: { findUnique } }, findUnique };
}

test('loads the matching live principal using only a token digest', async () => {
  const { apiKey, db, findUnique } = store();
  const result = await resolveApiKey(db, apiKey.token);
  expect(result).toMatchObject({ id: 'key', principal: { user_id: 'reader', org_id: 'org', workspace_id: 'workspace' } });
  expect(findUnique.mock.calls[0][0].where).toEqual({ digest: apiKey.digest });
});

test.each([
  ['expired', { expires_at: new Date(0) }],
  ['revoked', { revoked_at: new Date() }],
  ['wrong tenant', { org_id: 'another-org' }],
  ['wrong workspace', { workspace_id: 'another-workspace' }],
  ['old role', { role_id: 'previous-role' }],
  ['inactive principal', { user: { ...user, active: false } }],
  ['permission removed', { user: { ...user, role: { ...user.role, permissions: [] } } }],
])('denies a key that is %s', async (_reason, changes) => {
  const { apiKey, db } = store(changes);
  expect(await resolveApiKey(db, apiKey.token)).toBeNull();
});

test('rejects a non-key before reading the database', async () => {
  const { db, findUnique } = store();
  expect(await resolveApiKey(db, 'a session JWT')).toBeNull();
  expect(findUnique).not.toHaveBeenCalled();
});
