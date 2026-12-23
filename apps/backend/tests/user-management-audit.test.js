jest.mock('bcryptjs', () => ({ hash: jest.fn().mockResolvedValue('password-hash') }));
jest.mock('@prisma/client', () => {
  const db = {
    user: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    department: { findFirst: jest.fn() },
    organization: { findFirst: jest.fn() },
    organizationRole: { findFirst: jest.fn() },
    refreshToken: { deleteMany: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => db) };
});

const { PrismaClient } = require('@prisma/client');
const { createUser, updateUser, deactivateUser, reactivateUser, resetPassword } = require('../src/controllers/admin.controller');

const db = new PrismaClient();
const role = { id: 'role-1', name: 'Member', scope: 'organization', is_owner: false, org_id: 'org-1', position: 1, permissions: [] };
const target = { id: 'target-1', department_id: 'dept-1', role, authorized_departments: [] };
const actor = { user_id: 'actor-1', org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true };

beforeEach(() => {
  jest.clearAllMocks();
  db.user.create.mockResolvedValue(target);
  db.user.findFirst.mockResolvedValue(target);
  db.user.update.mockResolvedValue(target);
  db.organization.findFirst.mockResolvedValue(null);
  db.organizationRole.findFirst.mockResolvedValue(role);
  db.department.findFirst.mockResolvedValue({ id: 'dept-1' });
  db.$transaction.mockImplementation((callback) => callback(db));
  db.user.findUnique.mockResolvedValue({
    id: actor.user_id, active: true, role_id: 'owner', department_id: 'dept-1',
    role: { name: 'Owner', position: 2, org_id: actor.org_id },
    department: {
      workspace_id: actor.workspace_id,
      workspace: { org_id: actor.org_id, organization: { owner_user_id: actor.user_id } },
    },
  });
  db.auditLog.create.mockResolvedValue({});
});

test.each([
  ['user.create', createUser, {
    email: 'new@example.com', password: 'StrongPass123', role_id: 'role-1', department_id: 'dept-1',
  }],
  ['user.update', updateUser, { email: 'updated@example.com' }],
  ['user.deactivate', deactivateUser, {}],
  ['user.reactivate', reactivateUser, {}],
])('%s writes an audit row for the target user', async (action, handler, body) => {
  // On create the target ID comes from the inserted row.
  const params = handler === createUser ? {} : { id: target.id };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await handler({ user: actor, params, body }, res);

  expect(res.status.mock.calls).toEqual(handler === createUser ? [[201]] : []);
  expect(res.json).toHaveBeenCalledTimes(1);
  expect(db.auditLog.create).toHaveBeenCalledTimes(handler === createUser ? 2 : 1);
  expect(db.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      actor_id: actor.user_id,
      org_id: actor.org_id,
      action,
      resource_type: 'user',
      resource_id: target.id,
      metadata: undefined,
    }),
  });
});

test('a rejected user-management action produces a failure audit entry', async () => {
  db.user.findFirst.mockResolvedValue(null);
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await deactivateUser({ user: actor, params: { id: target.id } }, res);

  expect(res.status).toHaveBeenCalledWith(404);
  expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  expect(db.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ action: 'user.deactivate', status: 'failed', resource_id: target.id }),
  });
});

test('an admin password reset invalidates access and refresh tokens', async () => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await resetPassword({ user: actor, params: { id: target.id } }, res);

  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ temp_password: expect.any(String) }));
  expect(db.user.update).toHaveBeenCalledWith({ where: { id: target.id }, data: {
    password_hash: 'password-hash', failed_login_attempts: 0, locked_until: null, session_version: { increment: 1 },
  } });
  expect(db.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { user_id: target.id } });
});
