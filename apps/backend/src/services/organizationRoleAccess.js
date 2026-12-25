const { ROLE_LIST_PERMISSIONS } = require('../utils/permissions');

function canListOrganizationRoles(user) {
  return Boolean(user.is_owner || ROLE_LIST_PERMISSIONS.some((permission) => user.permissions?.includes(permission)));
}

function manageableDepartmentIds(user) {
  if (user.is_owner || user.role_scope !== 'department') return null;
  return [...new Set([user.role_department_id, ...(user.authorized_department_ids || [])].filter(Boolean))];
}

function visibleRolesWhere(user) {
  const accessibleDepartments = manageableDepartmentIds(user);
  return {
    org_id: user.org_id,
    ...(accessibleDepartments && {
      OR: [
        { scope: 'organization' },
        { scope: 'department', department_id: { in: accessibleDepartments } },
      ],
    }),
  };
}

async function listVisibleOrganizationRoles(db, user) {
  return db.organizationRole.findMany({
    where: visibleRolesWhere(user),
    select: { name: true, scope: true, department: { select: { name: true } } },
    orderBy: { position: 'desc' },
  });
}

module.exports = {
  ROLE_LIST_PERMISSIONS,
  canListOrganizationRoles,
  manageableDepartmentIds,
  visibleRolesWhere,
  listVisibleOrganizationRoles,
};
