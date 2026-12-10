const {
  folderSegments,
  resolveDocumentFolder,
} = require('../src/services/documentFolders');

describe('document folder authorization', () => {
  it('rejects absolute and traversal paths', () => {
    expect(folderSegments('../private')).toBeNull();
    expect(folderSegments('team/../private')).toBeNull();
    expect(folderSegments('C:\\private')).toBeNull();
  });

  it('creates nested folders with inherited role grants', async () => {
    const folders = new Map();
    let nextId = 1;
    const prisma = {
      documentFolder: {
        findUnique: jest.fn(async ({ where }) => folders.get(
          where.department_id_relative_path.relative_path
        ) || null),
        create: jest.fn(async ({ data }) => {
          const folder = {
            id: `folder-${nextId++}`,
            parent_folder_id: data.parent_folder_id,
            permissions_inherited: data.permissions_inherited,
            allowed_roles: data.allowed_roles.create,
          };
          folders.set(data.relative_path, folder);
          return folder;
        }),
      },
    };

    const result = await resolveDocumentFolder(prisma, {
      workspaceId: 'workspace-1',
      departmentId: 'department-1',
      folderPath: 'Finance/Reports',
      roleIds: ['finance-role', 'owner-role'],
      user: { is_owner: false, role_id: 'finance-role' },
    });

    expect(result).toEqual({
      folderId: 'folder-2',
      roleIds: ['finance-role', 'owner-role'],
    });
    expect(prisma.documentFolder.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({
        relative_path: 'Finance/Reports',
        parent_folder_id: 'folder-1',
        permissions_inherited: true,
        allowed_roles: {
          create: [{ role_id: 'finance-role' }, { role_id: 'owner-role' }],
        },
      }),
      include: { allowed_roles: { select: { role_id: true } } },
    }));
  });

  it('denies access when an existing folder does not grant the user role', async () => {
    const prisma = {
      documentFolder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'folder-1',
          parent_folder_id: null,
          permissions_inherited: false,
          allowed_roles: [{ role_id: 'finance-role' }],
        }),
        create: jest.fn(),
      },
    };

    const result = await resolveDocumentFolder(prisma, {
      workspaceId: 'workspace-1',
      departmentId: 'department-1',
      folderPath: 'Finance',
      roleIds: ['engineering-role'],
      user: { is_owner: false, role_id: 'engineering-role' },
    });

    expect(result).toEqual({
      error: 'You do not have access to this folder',
      status: 403,
    });
    expect(prisma.documentFolder.create).not.toHaveBeenCalled();
  });
});
