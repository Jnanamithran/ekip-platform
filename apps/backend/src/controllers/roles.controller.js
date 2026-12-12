const { logInternalError } = require('../utils/logging');
const { PrismaClient } = require('@prisma/client');
const { isDeepStrictEqual } = require('node:util');
const { PERMISSIONS } = require('../utils/permissions');
const { queueDocumentIndexOperation } = require('../services/documentIndexOperations');
const {
  belowRole, holdsPermissions, reject, hierarchyMutation, writeHierarchyAudit,
} = require('../services/roleHierarchy');

const prisma = new PrismaClient();
const MAX_ROLE_NAME_LENGTH = 48;
const roleSelect = {
  id: true, name: true, permissions: true, is_owner: true, scope: true, position: true,
  department_id: true, scope_review_required: true, department: { select: { name: true } },
};
const grantCounts = {
  users: true, document_access: true, document_folder_access: true, data_source_grants: true,
};

function roleAuditValues(role) {
  return {
    name: role.name,
    permissions: [...role.permissions].sort(),
    scope: role.scope,
    department_id: role.department_id,
    scope_review_required: role.scope_review_required,
    position: role.position,
  };
}

function validateRoleInput(name, permissions) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_ROLE_NAME_LENGTH ||
      name.trim().toLowerCase() === 'owner') {
    reject(400, 'Role name must be 1-48 characters; Owner is reserved.');
  }
  if (!Array.isArray(permissions) || permissions.some((permission) => !PERMISSIONS.includes(permission)) ||
      new Set(permissions).size !== permissions.length) {
    reject(400, 'Choose valid, non-duplicate permissions.');
  }
}

function manageableDepartmentIds(user) {
  if (user.is_owner || user.role_scope !== 'department') return null;
  return [...new Set([user.role_department_id, ...(user.authorized_department_ids || [])].filter(Boolean))];
}

function roleManagementError(user, role) {
  if (role.is_owner) return 'The Owner role is protected';
  if (!belowRole(user, role)) return 'You can only manage roles below your own role';
  if (role.scope_review_required && !user.is_owner) return 'Only the organization Owner can manage roles that require scope review';
  if (user.is_owner) return null;
  if (role.scope === 'organization' && user.role_scope === 'department') {
    return 'Department-scoped roles cannot manage organization-wide roles';
  }
  if (role.scope === 'department' && (
    !user.permissions.includes('departments:manage') ||
    !(user.department_ids || [user.department_id]).includes(role.department_id)
  )) return 'You cannot manage roles outside your department scope';
  return null;
}

async function validateRoleDepartment(db, user, scope, departmentId) {
  if (scope === 'organization') {
    if (!user.is_owner && user.role_scope === 'department') {
      reject(403, 'Department-scoped roles cannot create organization-wide roles');
    }
    if (departmentId != null) reject(400, 'Organization-wide roles cannot have a department');
    return null;
  }
  if (scope !== 'department' || typeof departmentId !== 'string' || !departmentId) {
    reject(400, 'Department-scoped roles require a department');
  }
  if (!user.is_owner && (
    !user.permissions.includes('departments:manage') ||
    !(user.department_ids || [user.department_id]).includes(departmentId)
  )) reject(403, 'You need department-management access to that department');
  const department = await db.department.findFirst({
    where: {
      id: departmentId,
      workspace: { id: user.workspace_id, org_id: user.org_id },
    },
    select: { id: true },
  });
  if (!department) reject(404, 'Department not found');
  return department.id;
}

async function listRoles(req, res) {
  try {
    const user = req.user;
    const accessibleDepartments = manageableDepartmentIds(user);
    const roles = await prisma.organizationRole.findMany({
      where: {
        org_id: user.org_id,
        ...(accessibleDepartments && {
          OR: [
            { scope: 'organization' },
            { scope: 'department', department_id: { in: accessibleDepartments } },
          ],
        }),
      },
      select: { ...roleSelect, org_id: true, _count: { select: grantCounts } },
      orderBy: { position: 'desc' },
    });
    res.json({
      roles: roles.map(({ _count, org_id, ...role }) => {
        const resource = { ...role, org_id };
        const manageError = user.is_owner || user.permissions.includes('roles:manage')
          ? roleManagementError(user, resource) : 'You need permission to manage roles';
        return {
          ...role,
          member_count: _count.users,
          document_count: _count.document_access,
          folder_count: _count.document_folder_access,
          data_source_grant_count: _count.data_source_grants,
          management_error: manageError,
          can_manage: !manageError,
          can_assign: !role.is_owner && !role.scope_review_required && belowRole(user, resource) &&
            holdsPermissions(user, role.permissions),
        };
      }),
      permissions: PERMISSIONS,
    });
  } catch (err) {
    logInternalError('[roles] list failed', err);
    res.status(500).json({ error: 'Could not load organization roles' });
  }
}

const roleMutation = (action, mutate) => hierarchyMutation(prisma, {
  permission: 'roles:manage', action, type: 'role', conflict: 'A role with that name already exists',
}, mutate);

const createRole = roleMutation('role.create', async (db, req, attempt) => {
  const { name, permissions, scope = 'organization', department_id: departmentId = null } = req.body || {};
  const user = req.user;
  validateRoleInput(name, permissions);
  if (!holdsPermissions(user, permissions)) reject(403, 'You cannot grant permissions that you do not have');
  const department_id = await validateRoleDepartment(db, user, scope, departmentId);

  // Insert immediately below the caller, with the Owner role at the top.
  const ceiling = user.is_owner
    ? (await db.organizationRole.findFirst({
      where: { org_id: user.org_id, is_owner: true }, select: { position: true },
    }))?.position
    : user.role_position;
  if (!Number.isInteger(ceiling)) reject(409, 'The organization role hierarchy is unavailable');
  attempt.after = { position: ceiling };
  await db.organizationRole.updateMany({
    where: { org_id: user.org_id, position: { gte: ceiling } },
    data: { position: { increment: 1 } },
  });
  const role = await db.organizationRole.create({
    data: { org_id: user.org_id, name: name.trim(), permissions, scope, department_id, position: ceiling },
    select: roleSelect,
  });
  attempt.resource.id = role.id;
  attempt.after = roleAuditValues(role);
  await writeHierarchyAudit(db, req, attempt);
  return { status: 201, body: { role } };
});

async function managedRole(db, req, attempt) {
  const role = await db.organizationRole.findFirst({
    where: { id: req.params.id, org_id: req.user.org_id },
    include: { _count: { select: grantCounts } },
  });
  if (!role) reject(404, 'Role not found');
  attempt.before = roleAuditValues(role);
  if (attempt.action === 'role.update') attempt.after = { position: role.position };
  const error = roleManagementError(req.user, role);
  if (error) reject(403, error);
  return role;
}

function verifyNoRoleGrants(role, error) {
  const { users, document_access, document_folder_access, data_source_grants } = role._count;
  if (users || document_access || document_folder_access || data_source_grants) {
    reject(409, error, {
      affected_users: users,
      affected_documents: document_access,
      affected_folders: document_folder_access,
      affected_data_source_grants: data_source_grants,
    });
  }
}

async function queueRoleAccessUpdates(db, role) {
  const grants = { some: { role_id: role.id } };
  const documents = await db.document.findMany({
    where: {
      department: { workspace: { org_id: role.org_id } },
      OR: [
        { folder_id: null, allowed_roles: grants },
        { inherits_folder_permissions: false, allowed_roles: grants },
        { inherits_folder_permissions: true, folder: { allowed_roles: grants } },
      ],
    },
    select: { id: true, access_version: true, department: { select: { workspace_id: true } } },
    orderBy: { id: 'asc' },
  });
  for (const document of documents) {
    const updated = await db.document.updateMany({
      where: { id: document.id, access_version: document.access_version, status: { not: 'Processing' } },
      data: { access_version: { increment: 1 } },
    });
    if (!updated.count) reject(409, 'A document is processing or its access changed. Try again after processing finishes.');
    await queueDocumentIndexOperation(db, {
      org_id: role.org_id, workspace_id: document.department.workspace_id, document_id: document.id,
    }, 'Access');
  }
  return documents.length > 0;
}

const updateRole = roleMutation('role.update', async (db, req, attempt) => {
  const { name, permissions, scope, department_id: requestedDepartmentId } = req.body || {};
  const role = await managedRole(db, req, attempt);
  if (name === undefined && permissions === undefined && scope === undefined && requestedDepartmentId === undefined) {
    reject(400, 'Provide role details to update');
  }
  if (role.scope_review_required && scope === undefined) {
    reject(403, 'Only the organization Owner can explicitly resolve this role’s scope');
  }
  const nextName = name === undefined ? role.name : name;
  const nextPermissions = permissions === undefined ? role.permissions : permissions;
  const nextScope = scope === undefined ? role.scope : scope;
  const nextDepartmentId = requestedDepartmentId === undefined
    ? (scope === 'organization' ? null : role.department_id)
    : requestedDepartmentId;
  validateRoleInput(nextName, nextPermissions);
  const permissionsChanged = !isDeepStrictEqual(attempt.before.permissions, [...nextPermissions].sort());
  if (permissionsChanged && !holdsPermissions(req.user, nextPermissions)) {
    reject(403, 'You cannot grant permissions that you do not have');
  }
  const scopeChanged = role.scope_review_required || role.scope !== nextScope || role.department_id !== nextDepartmentId;
  let department_id = role.department_id;
  if (scopeChanged) {
    department_id = await validateRoleDepartment(db, req.user, nextScope, nextDepartmentId);
    verifyNoRoleGrants(role, 'Reassign users and access grants before changing a role’s scope or department');
  }
  const updated = await db.organizationRole.update({
    where: { id: role.id },
    data: {
      name: nextName.trim(), permissions: nextPermissions, scope: nextScope, department_id,
      ...(role.scope_review_required && { scope_review_required: false }),
    },
    select: roleSelect,
  });
  attempt.after = roleAuditValues(updated);
  const pending = permissionsChanged && await queueRoleAccessUpdates(db, role);
  await writeHierarchyAudit(db, req, attempt);
  return { body: { role: updated, ...(pending && { index_sync_pending: true }) } };
});

const deleteRole = roleMutation('role.delete', async (db, req, attempt) => {
  // A grant being written concurrently must finish before we count references.
  await db.$queryRaw`SELECT id FROM "OrganizationRole"
    WHERE id = ${req.params.id} AND org_id = ${req.user.org_id} FOR UPDATE`;
  const role = await managedRole(db, req, attempt);
  verifyNoRoleGrants(role, 'Reassign all users and access grants before deleting this role');
  await db.organizationRole.delete({ where: { id: role.id } });
  await db.organizationRole.updateMany({
    where: { org_id: req.user.org_id, position: { gt: role.position } },
    data: { position: { decrement: 1 } },
  });
  await writeHierarchyAudit(db, req, attempt);
  return { body: { deleted: true } };
});

const reorderRole = roleMutation('role.reorder', async (db, req, attempt) => {
  const role = await managedRole(db, req, attempt);
  const targetId = req.body?.target_role_id;
  if (typeof targetId !== 'string' || !targetId || targetId.length > 128 || targetId === role.id) {
    reject(400, 'Choose a different destination role');
  }
  attempt.metadata = { target_role_id: targetId };
  const target = await db.organizationRole.findFirst({ where: { id: targetId, org_id: req.user.org_id } });
  if (!target) reject(404, 'Destination role not found');
  attempt.after = { position: target.position };
  const range = target.position > role.position
    ? { gt: role.position, lte: target.position } : { gte: target.position, lt: role.position };
  const where = { org_id: req.user.org_id, position: range };
  const shifted = await db.organizationRole.findMany({ where, orderBy: { position: 'desc' } });
  if (shifted.some((other) => roleManagementError(req.user, other))) {
    reject(403, 'You can only reorder across roles you can manage');
  }
  const offset = target.position > role.position ? -1 : 1;
  await db.organizationRole.updateMany({ where, data: { position: { increment: offset } } });
  await db.organizationRole.update({ where: { id: role.id }, data: { position: target.position } });
  attempt.metadata.shifted_roles = shifted.map(({ id, position }) => ({
    role_id: id, before_position: position, after_position: position + offset,
  }));
  await writeHierarchyAudit(db, req, attempt);
  return { body: { reordered: true } };
});

module.exports = { listRoles, createRole, updateRole, deleteRole, reorderRole };
