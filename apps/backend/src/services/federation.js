const { randomBytes, timingSafeEqual } = require('node:crypto');
const { hashToken } = require('../utils/refreshToken');

function getConnection(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,40}$/.test(slug) ||
      ['1', 'true', 'yes'].includes(String(process.env.EKIP_OFFLINE).toLowerCase())) return null;
  const profiles = JSON.parse(process.env.EKIP_SSO_CONNECTIONS || '{}');
  const connection = Object.hasOwn(profiles, slug) ? profiles[slug] : null;
  if (!connection || !['oidc', 'saml'].includes(connection.protocol) ||
      !connection.orgId || !connection.workspaceId || !connection.departmentId || !connection.defaultRoleId) return null;
  return { ...connection, slug };
}

function secret(variable) {
  return typeof variable === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(variable) ? process.env[variable] || '' : '';
}

function scimBearerMatches(connection, authorization) {
  const bearer = typeof authorization === 'string' && /^Bearer ([^\s]{32,500})$/.exec(authorization)?.[1];
  const expected = secret(connection.scimTokenEnv);
  return Boolean(bearer && expected.length >= 32 &&
    timingSafeEqual(Buffer.from(hashToken(bearer)), Buffer.from(hashToken(expected))));
}

function roleForGroups(connection, groups) {
  const groupSet = new Set(typeof groups === 'string' ? [groups] : Array.isArray(groups) ? groups : []);
  return Object.entries(connection.groupRoles || {}).find(([group]) => groupSet.has(group))?.[1]
    || connection.defaultRoleId;
}

async function scopedRole(db, connection, roleId) {
  return db.organizationRole.findFirst({
    where: {
      id: roleId, org_id: connection.orgId, is_owner: false, scope_review_required: false,
      OR: [{ scope: 'organization' }, { scope: 'department', department_id: connection.departmentId }],
    },
    select: { id: true },
  });
}

function userBinding(connection) {
  return {
    department_id: connection.departmentId,
    department: { workspace: { id: connection.workspaceId, org_id: connection.orgId } },
    owned_organization: { is: null },
  };
}

function opaqueCode() {
  return randomBytes(32).toString('base64url');
}

async function invalidateSessions(db, userId, data) {
  const result = await db.user.update({
    where: { id: userId },
    data: { ...data, session_version: { increment: 1 } },
  });
  await db.refreshToken.deleteMany({ where: { user_id: userId } });
  return result;
}

module.exports = {
  getConnection, secret, scimBearerMatches, roleForGroups, scopedRole, userBinding, opaqueCode, invalidateSessions,
};
