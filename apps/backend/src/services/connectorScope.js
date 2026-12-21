const { offline } = require('./modelRegistry');

function connectorScope(user) {
  return {
    org_id: user.org_id,
    workspace_id: user.workspace_id,
    enabled: true,
    ...(offline() && { kind: 'folder' }),
    ...(!user.is_owner && { department_id: { in: user.department_ids }, role_ids: { has: user.role_id } }),
  };
}

module.exports = { connectorScope };
