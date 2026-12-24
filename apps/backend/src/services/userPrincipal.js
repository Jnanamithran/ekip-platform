const { OWNER_PERMISSIONS } = require('../utils/permissions');

const principalSelect = {
  id: true,
  email: true,
  active: true,
  session_version: true,
  role_id: true,
  department_id: true,
  integration_tokens: {
    where: { provider: 'google' },
    select: { drive_permission_id: true, drive_org_id: true, drive_workspace_id: true },
  },
  role: {
    select: {
      id: true, name: true, permissions: true, is_owner: true, scope: true,
      department_id: true, scope_review_required: true, position: true, org_id: true,
    },
  },
  department: {
    select: {
      name: true,
      workspace_id: true,
      workspace: { select: { org_id: true, chat_model: true, organization: { select: { owner_user_id: true } } } },
    },
  },
  authorized_departments: {
    select: { department: { select: { id: true, workspace_id: true, workspace: { select: { org_id: true } } } } },
  },
};

function principalFromUser(user) {
  const workspaceId = user.department.workspace_id;
  const orgId = user.department.workspace.org_id;
  const isOwner = user.department.workspace.organization.owner_user_id === user.id;
  const departmentIds = new Set([user.department_id]);
  for (const { department } of user.authorized_departments || []) {
    if (department && department.workspace_id === workspaceId && department.workspace?.org_id === orgId) {
      departmentIds.add(department.id);
    }
  }
  const identity = user.integration_tokens?.find((token) =>
    token.drive_org_id === orgId && token.drive_workspace_id === workspaceId && token.drive_permission_id
  );
  return {
    user_id: user.id,
    ...(identity && { drive_permission_id: identity.drive_permission_id }),
    email: user.email,
    org_id: orgId,
    workspace_id: workspaceId,
    ...(user.department.workspace.chat_model && { chat_model: user.department.workspace.chat_model }),
    department_id: user.department_id,
    department: user.department.name,
    department_ids: [...departmentIds],
    authorized_department_ids: [...departmentIds].filter((id) => id !== user.department_id),
    role_id: user.role_id,
    role_position: user.role.org_id === orgId ? user.role.position : null,
    role: isOwner ? 'Owner' : user.role.name,
    role_scope: user.role.scope,
    role_department_id: user.role.department_id,
    role_scope_review_required: user.role.scope_review_required,
    permissions: isOwner ? OWNER_PERMISSIONS : user.role.permissions,
    is_owner: isOwner,
  };
}

function manageableDepartmentIds(user) {
  if (user.is_owner || user.role_scope !== 'department') return null;
  return [...new Set([user.role_department_id, ...(user.authorized_department_ids || [])].filter(Boolean))];
}

module.exports = { principalSelect, principalFromUser, manageableDepartmentIds };
