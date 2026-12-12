const { documentAccessWhere } = require('./documentAuthorization');
const { belowRoleWhere } = require('./roleHierarchy');

const SEARCH_PERMISSION = 'documents:search';
const roleSelect = { id: true, name: true, is_owner: true, scope: true, department_id: true };

function departmentWhere(user) {
  return {
    workspace: { id: user.workspace_id, org_id: user.org_id },
    ...(!user.is_owner && { id: { in: user.department_ids || [user.department_id] } }),
  };
}

function roleWhere(user, searchOnly) {
  return {
    ...belowRoleWhere(user),
    scope_review_required: false,
    OR: [
      { is_owner: false, ...(searchOnly && { permissions: { has: SEARCH_PERMISSION } }) },
      ...(user.is_owner ? [{ is_owner: true }] : []),
    ],
  };
}

async function roleOptions(prisma, user, { searchOnly = true } = {}) {
  const departments = await prisma.department.findMany({
    where: departmentWhere(user), select: { id: true, name: true }, orderBy: { name: 'asc' },
  });
  const roles = await prisma.organizationRole.findMany({
    where: {
      ...roleWhere(user, searchOnly),
      AND: [{ OR: [
        { scope: 'organization' },
        { scope: 'department', department_id: { in: departments.map(({ id }) => id) } },
      ] }],
    },
    select: roleSelect,
    orderBy: { name: 'asc' },
  });
  return { roles, departments };
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function validRoleSelection(body) {
  return validId(body?.role_id) && (body.department_id == null || validId(body.department_id));
}

async function resolveRole(prisma, user, { role_id, department_id }, { searchOnly = true } = {}) {
  const role = await prisma.organizationRole.findFirst({
    where: { id: role_id, ...roleWhere(user, searchOnly) },
    select: { ...roleSelect, ...(!searchOnly && { permissions: true }) },
  });
  if (!role) return null;
  if (role.is_owner) {
    return user.is_owner && department_id == null ? { ...user, role_id } : null;
  }
  if (!department_id || (role.scope !== 'organization' && (
    role.scope !== 'department' || role.department_id !== department_id
  ))) return null;
  const department = await prisma.department.findFirst({
    where: { AND: [departmentWhere(user), { id: department_id }] }, select: { id: true },
  });
  if (!department) return null;
  return {
    org_id: user.org_id, workspace_id: user.workspace_id, department_id,
    department_ids: [department_id], authorized_department_ids: [],
    role_id, role_scope: role.scope, role_department_id: role.department_id,
    role: role.name, permissions: role.permissions, is_owner: false,
  };
}

function toRbac(user) {
  return {
    org_id: user.org_id, workspace_id: user.workspace_id, department_id: user.department_id,
    department_ids: documentAccessWhere(user).department_id?.in || user.department_ids || [user.department_id],
    role_id: user.role_id, allowed_role_ids: [user.role_id], is_owner: user.is_owner,
  };
}

module.exports = { SEARCH_PERMISSION, departmentWhere, roleOptions, validId, validRoleSelection, resolveRole, toRbac };
