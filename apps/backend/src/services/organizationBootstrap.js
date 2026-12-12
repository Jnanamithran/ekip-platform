const { OWNER_PERMISSIONS } = require('../utils/permissions');

function bootstrapOrganization(prisma, { organizationName, workspaceName, departmentName, email, passwordHash }) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: organizationName,
        workspaces: {
          create: {
            name: workspaceName,
            departments: { create: { name: departmentName, is_default: true } },
          },
        },
      },
      include: { workspaces: { include: { departments: true } } },
    });
    const workspace = org.workspaces[0];
    const department = workspace.departments[0];
    const ownerRole = await tx.organizationRole.create({
      data: {
        org_id: org.id,
        name: 'Owner',
        permissions: OWNER_PERMISSIONS,
        is_owner: true,
        position: 0,
      },
    });
    const owner = await tx.user.create({
      data: {
        email,
        password_hash: passwordHash,
        role_id: ownerRole.id,
        department_id: department.id,
      },
      select: { id: true, email: true, role_id: true },
    });
    await tx.organization.update({
      where: { id: org.id },
      data: { owner_user_id: owner.id },
    });
    return { org, workspace, department, owner };
  });
}

module.exports = { bootstrapOrganization };
