const { createHash, randomBytes } = require('node:crypto');
const { principalFromUser, principalSelect } = require('./userPrincipal');

const keyPattern = /^ekip_key_[A-Za-z0-9_-]{43}$/;

function hashKey(token) {
  return createHash('sha256').update(token).digest('hex');
}

function createKey() {
  const token = 'ekip_key_' + randomBytes(32).toString('base64url');
  return { token, digest: hashKey(token) };
}

async function resolveApiKey(db, token) {
  if (!keyPattern.test(token)) return null;
  const key = await db.publicApiKey.findUnique({
    where: { digest: hashKey(token) },
    include: { user: { select: principalSelect } },
  });
  if (!key || key.revoked_at || key.expires_at <= new Date() || !key.user.active) return null;
  const principal = principalFromUser(key.user);
  if (
    key.org_id !== principal.org_id ||
    key.org_id !== key.user.role.org_id ||
    key.workspace_id !== principal.workspace_id ||
    key.role_id !== principal.role_id ||
    key.is_owner !== principal.is_owner ||
    (!principal.is_owner && principal.role_scope_review_required) ||
    !principal.permissions.includes('documents:search')
  ) return null;
  return { id: key.id, principal };
}

module.exports = { createKey, resolveApiKey };
