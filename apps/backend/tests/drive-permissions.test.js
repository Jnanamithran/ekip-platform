const { drivePermissionSnapshot, sourceAclWhere } = require('../src/services/drivePermissions');
const { principalFromUser } = require('../src/services/userPrincipal');

const now = Date.parse('2026-12-20T06:00:00Z');
const user = {
  id: 'ekip-user',
  department_id: 'people',
  department: { workspace_id: 'workspace', workspace: { org_id: 'organization', organization: {} } },
  role: { permissions: ['documents:search'], org_id: 'organization' },
};

test('allows only direct user grants and excludes group, domain, public and inaccessible grants', () => {
  const grants = [
    { id: 'google-owner', type: 'user', role: 'owner' },
    { id: 'google-reader', type: 'user', role: 'reader' },
    { id: 'removed-user', type: 'user', role: 'reader', deleted: true },
    { id: 'expired-user', type: 'user', role: 'writer', expirationTime: new Date(now - 1).toISOString() },
    { id: 'invalid-expiry', type: 'user', role: 'writer', expirationTime: 'invalid' },
    { id: 'google-group', type: 'group', role: 'reader' },
    { id: 'domain', type: 'domain', role: 'reader' },
    { id: 'public', type: 'anyone', role: 'reader' },
  ];
  expect(drivePermissionSnapshot(grants, now, 300).identities).toEqual(['google-owner', 'google-reader']);
});

test('stops extending source grants after revocation, and caps freshness at the next permission expiry', () => {
  const expires = new Date(now + 20000).toISOString();
  const reader = { id: 'google-reader', type: 'user', role: 'reader', expirationTime: expires };
  expect(drivePermissionSnapshot([reader], now, 300).expiresAt.toISOString()).toBe(expires);
  expect(drivePermissionSnapshot([], now + 1000, 300).identities).toEqual([]);
  expect(drivePermissionSnapshot([reader], now + 20000, 300).identities).toEqual([]);
});

test('matches only a connected identity in the current tenant and workspace', () => {
  const connected = { drive_permission_id: 'google-reader', drive_org_id: 'organization',
    drive_workspace_id: 'workspace' };
  expect(principalFromUser({ ...user, integration_tokens: [{ ...connected, drive_workspace_id: 'another' }] })
    .drive_permission_id).toBeUndefined();
  const principal = principalFromUser({ ...user, integration_tokens: [connected] });
  expect(principal.drive_permission_id).toBe('google-reader');
  expect(sourceAclWhere(principal).NOT.OR).toContainEqual({
    NOT: { source_acl_identities: { has: 'google-reader' } },
  });
});

test('does not let an unmapped workspace owner read mirrored copies', () => {
  expect(sourceAclWhere({ ...user, is_owner: true })).toEqual({ source_acl_source_id: null });
});
