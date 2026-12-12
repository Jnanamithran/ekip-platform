const { logInternalError } = require('../utils/logging');
const audit = require('../utils/audit');
const { principalSelect, principalFromUser } = require('./userPrincipal');

function belowRole(user, role) {
  return role.org_id === user.org_id && (user.is_owner || (
    !role.is_owner && Number.isInteger(user.role_position) && Number.isInteger(role.position) &&
    role.position < user.role_position
  ));
}

function belowRoleWhere(user) {
  return {
    org_id: user.org_id,
    ...(!user.is_owner && {
      is_owner: false,
      position: { lt: user.role_position ?? 0 },
    }),
  };
}

function belowUser(user, target) {
  return user.org_id === target.org_id && (user.is_owner || (
    !target.is_owner && Number.isInteger(user.role_position) && Number.isInteger(target.role_position) &&
    target.role_position < user.role_position
  ));
}

function holdsPermissions(user, permissions) {
  return user.is_owner || permissions.every((permission) => user.permissions.includes(permission));
}

function reject(status, message, details) {
  throw Object.assign(new Error(message), { hierarchyStatus: status, details });
}

async function currentPrincipal(db, user) {
  const record = await db.user.findUnique({ where: { id: user.user_id }, select: principalSelect });
  if (!record?.active) return null;
  const principal = principalFromUser(record);
  if (principal.org_id !== user.org_id || principal.workspace_id !== user.workspace_id ||
      (!principal.is_owner && principal.role_scope_review_required)) return null;
  return principal;
}

function hierarchyMutation(prisma, { permission, action, type, conflict }, mutate) {
  return async (req, res) => {
    const attempt = {
      action: typeof action === 'function' ? action(req) : action,
      resource: { type, id: req.params?.id },
      before: null,
      after: null,
    };
    if (attempt.action === 'role.assign' && typeof req.body?.role_id === 'string' &&
        req.body.role_id.length <= 128) {
      attempt.after = { role_id: req.body.role_id, position: null };
    }
    try {
      const result = await prisma.$transaction(async (db) => {
        // Serialize rank and assignment mutations in this organization before reading authority.
        await db.$queryRaw`SELECT id FROM "Organization" WHERE id = ${req.user.org_id} FOR NO KEY UPDATE`;
        const actor = await currentPrincipal(db, req.user);
        if (!actor || !holdsPermissions(actor, [permission])) {
          reject(403, 'You do not have permission to do this');
        }
        req.user = actor;
        return mutate(db, req, attempt);
      }, { isolationLevel: 'ReadCommitted' });
      if (result.status) res.status(result.status);
      return res.json(result.body);
    } catch (error) {
      const status = error.hierarchyStatus ?? (error.code === 'P2002' && conflict ? 409 : 500);
      if (status === 500) logInternalError('[role-hierarchy] mutation failed', error);
      const message = error.hierarchyStatus ? error.message
        : status === 409 ? conflict : 'Could not complete the request';
      await audit.log(req, attempt.action, attempt.resource, {
        status: 'failed', reason: message, before: attempt.before, after: attempt.after,
        ...attempt.metadata,
      });
      return res.status(status).json({ error: message, ...error.details });
    }
  };
}

function writeHierarchyAudit(db, req, attempt) {
  const { action, resource, before, after, metadata } = attempt;
  return audit.write(db, req, action, resource, { before, after, ...metadata });
}

module.exports = {
  belowRole, belowRoleWhere, belowUser, currentPrincipal, holdsPermissions, reject,
  hierarchyMutation, writeHierarchyAudit,
};
