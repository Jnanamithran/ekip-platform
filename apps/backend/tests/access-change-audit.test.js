const mockPrisma = {
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  auditLog: { create: jest.fn() },
  organization: { findFirst: jest.fn() },
  organizationRole: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), delete: jest.fn(), count: jest.fn() },
  department: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), create: jest.fn(), delete: jest.fn() },
  user: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), count: jest.fn() },
  document: { count: jest.fn(), findMany: jest.fn() },
  userAuthorizedDepartment: { count: jest.fn() },
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const { createRole, updateRole, deleteRole } = require('../src/controllers/roles.controller');
const {
  updateUser, createDepartment, updateDepartment, deleteDepartment,
} = require('../src/controllers/admin.controller');

const oldRole = {
  name: 'Reader',
  permissions: ['documents:search'],
  scope: 'organization',
  department_id: null,
  scope_review_required: false,
  position: 1,
};
const oldDepartment = { name: 'Finance', description: 'Accounting' };

async function invoke(handler, id, body) {
  const req = {
    user: { user_id: 'owner', org_id: 'org', workspace_id: 'workspace', is_owner: true },
    params: { id },
    body,
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await handler(req, res);
  return res;
}

function expectAudit(action, type, id, before, after) {
  const events = mockPrisma.auditLog.create.mock.calls
    .map(([{ data }]) => data)
    .filter((data) => data.action === action);
  expect(events).toEqual([expect.objectContaining({
    actor_id: 'owner', action, resource_type: type, resource_id: id,
    metadata: { before, after },
  })]);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.$transaction.mockImplementation((callback) => callback(mockPrisma));
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'owner', active: true, role_id: 'owner-role', department_id: 'dept',
    role: { name: 'Owner', org_id: 'org', position: 2 },
    department: { workspace_id: 'workspace', workspace: { org_id: 'org', organization: { owner_user_id: 'owner' } } },
  });
  mockPrisma.document.findMany.mockResolvedValue([]);
});

test('records permissions and role details before and after editing a role', async () => {
  const newRole = { ...oldRole, name: 'Uploader', permissions: ['documents:upload'] };
  mockPrisma.organizationRole.findFirst.mockResolvedValue({ id: 'role', org_id: 'org', ...oldRole });
  mockPrisma.organizationRole.update.mockResolvedValue({ id: 'role', ...newRole });

  await invoke(updateRole, 'role', { name: ' Uploader ', permissions: newRole.permissions });

  expectAudit('role.update', 'role', 'role', oldRole, newRole);
});

test('records the role edit without refreshing document ACLs for permission ordering alone', async () => {
  const role = { id: 'role', org_id: 'org', ...oldRole, permissions: ['documents:search', 'documents:upload'] };
  const reordered = [...role.permissions].reverse();
  mockPrisma.organizationRole.findFirst.mockResolvedValue(role);
  mockPrisma.organizationRole.update.mockResolvedValue({ ...role, permissions: reordered });

  const res = await invoke(updateRole, 'role', { permissions: reordered });

  expect(res.status).not.toHaveBeenCalled();
  const saved = { ...oldRole, permissions: role.permissions };
  expectAudit('role.update', 'role', 'role', saved, saved);
  expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
});

test('records membership changes including removal of a redundant department grant', async () => {
  const before = { role_id: 'old-role', department_id: 'old-dept', additional_department_ids: ['new-dept'] };
  const after = { role_id: 'new-role', department_id: 'new-dept', additional_department_ids: [] };
  mockPrisma.user.findFirst.mockResolvedValue({
    id: 'target',
    ...before,
    role: { id: 'old-role', org_id: 'org', position: 0 },
    authorized_departments: [{ department_id: 'new-dept' }],
  });
  mockPrisma.organizationRole.findFirst.mockResolvedValue({
    id: 'new-role', org_id: 'org', scope: 'organization', position: 1, permissions: [],
  });
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'new-dept' });
  mockPrisma.user.update.mockResolvedValue({
    id: 'target', ...after, role: { name: 'Reader', scope: 'organization' }, authorized_departments: [],
  });

  await invoke(updateUser, 'target', { role_id: 'new-role', department_id: 'new-dept' });

  expectAudit('user.access.update', 'user', 'target', before, after);
  expectAudit('role.assign', 'user', 'target', { role_id: 'old-role', position: 0 }, { role_id: 'new-role', position: 1 });
  expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(3);
  expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ action: 'user.update', resource_id: 'target' }),
  });
});

test('records stored department metadata after normalization', async () => {
  const after = { name: 'Finance', description: null };
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'dept', ...oldDepartment });
  mockPrisma.department.update.mockResolvedValue({ id: 'dept', ...after });

  await invoke(updateDepartment, 'dept', { description: ' ' });

  expectAudit('department.update', 'department', 'dept', oldDepartment, after);
});

test('records a role lifecycle with null on the absent side', async () => {
  mockPrisma.organizationRole.findFirst.mockResolvedValueOnce({ position: 1 });
  mockPrisma.organizationRole.create.mockResolvedValue({ id: 'role', ...oldRole });
  await invoke(createRole, 'role', oldRole);
  expectAudit('role.create', 'role', 'role', null, oldRole);
  mockPrisma.auditLog.create.mockClear();
  mockPrisma.organizationRole.findFirst.mockResolvedValue({
    id: 'role', org_id: 'org', _count: { users: 0, document_access: 0 }, ...oldRole,
  });
  mockPrisma.organizationRole.delete.mockResolvedValue({ id: 'role', ...oldRole });
  await invoke(deleteRole, 'role');
  expectAudit('role.delete', 'role', 'role', oldRole, null);
});

test('records a department lifecycle with null on the absent side', async () => {
  mockPrisma.department.create.mockResolvedValue({ id: 'dept', ...oldDepartment });
  await invoke(createDepartment, 'dept', oldDepartment);
  expectAudit('department.create', 'department', 'dept', null, oldDepartment);
  mockPrisma.auditLog.create.mockClear();
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'dept', ...oldDepartment });
  mockPrisma.department.delete.mockResolvedValue({ id: 'dept', ...oldDepartment });
  await invoke(deleteDepartment, 'dept');
  expectAudit('department.delete', 'department', 'dept', oldDepartment, null);
});
