function folderSegments(folderPath) {
  if (folderPath === undefined || folderPath === null || folderPath === '') return [];
  if (typeof folderPath !== 'string' || folderPath.length > 2048 || folderPath.includes('\0')) {
    return null;
  }
  const normalized = folderPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) =>
    !segment || segment === '.' || segment === '..' || segment.trim() !== segment ||
    segment.length > 255 || segment.split('').some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )) return null;
  return segments;
}

async function findFolder(prisma, departmentId, relativePath) {
  return prisma.documentFolder.findUnique({
    where: { department_id_relative_path: { department_id: departmentId, relative_path: relativePath } },
    include: { allowed_roles: { select: { role_id: true } } },
  });
}

async function resolveDocumentFolder(prisma, {
  workspaceId,
  departmentId,
  folderPath,
  roleIds,
  user,
}) {
  const segments = folderSegments(folderPath);
  if (segments === null) {
    return { error: 'Folder path is invalid', status: 400 };
  }
  if (!segments.length) return { folderId: null, roleIds };

  let parent = null;
  let inheritedRoleIds = [];
  const pathParts = [];

  for (const name of segments) {
    pathParts.push(name);
    const relativePath = pathParts.join('/');
    let folder = await findFolder(prisma, departmentId, relativePath);

    if (!folder) {
      try {
        folder = await prisma.documentFolder.create({
          data: {
            workspace_id: workspaceId,
            department_id: departmentId,
            parent_folder_id: parent?.id || null,
            name,
            relative_path: relativePath,
            permissions_inherited: Boolean(parent),
            allowed_roles: {
              create: (parent ? inheritedRoleIds : roleIds)
                .map((role_id) => ({ role_id })),
            },
          },
          include: { allowed_roles: { select: { role_id: true } } },
        });
      } catch (error) {
        if (error.code !== 'P2002') throw error;
        folder = await findFolder(prisma, departmentId, relativePath);
        if (!folder) throw error;
      }
    }

    if (folder.parent_folder_id !== (parent?.id || null)) {
      return { error: 'Folder hierarchy is inconsistent', status: 409 };
    }
    if (folder.permissions_inherited) {
      inheritedRoleIds = folder.allowed_roles.map(({ role_id }) => role_id);
    } else {
      inheritedRoleIds = folder.allowed_roles.map(({ role_id }) => role_id);
    }
    if (!inheritedRoleIds.length) {
      return { error: 'Folder has no configured access roles', status: 409 };
    }
    parent = folder;
  }

  if (!user.is_owner && !inheritedRoleIds.includes(user.role_id)) {
    return { error: 'You do not have access to this folder', status: 403 };
  }
  return { folderId: parent.id, roleIds: inheritedRoleIds };
}

async function lockDocumentFolders(db, departmentId) {
  const key = JSON.stringify(['document-folders', departmentId]);
  await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}

module.exports = { folderSegments, resolveDocumentFolder, lockDocumentFolders };
