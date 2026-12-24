const mockDb = {
  connectorSource: { findFirst: jest.fn(), deleteMany: jest.fn() },
  document: { findMany: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
  documentIndexOperation: { upsert: jest.fn() },
  auditLog: { create: jest.fn() },
};
const mockPrisma = {
  user: { findUnique: jest.fn() },
  $transaction: jest.fn((operation) => operation(mockDb)),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('../src/utils/jwt', () => ({ verifyAccessToken: () => ({ user_id: 'admin' }) }));

const express = require('express');
const request = require('supertest');
const connectorRoutes = require('../src/routes/connectors.routes');
const { sourceAclWhere } = require('../src/services/drivePermissions');

const app = express().use('/connectors', connectorRoutes);
const tenant = { org_id: 'organization', workspace_id: 'workspace' };
const scope = { ...tenant, id: 'connector' };
const user = {
  id: 'admin',
  active: true,
  role_id: 'role',
  role: { name: 'Workspace manager', scope: 'organization', permissions: ['workspace:manage'] },
  department: {
    workspace_id: tenant.workspace_id,
    workspace: { org_id: tenant.org_id, organization: { owner_user_id: 'owner' } },
  },
};

function removeConnector() {
  return request(app).delete('/connectors/connector').set('Authorization', 'Bearer session');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(user);
  mockDb.connectorSource.deleteMany.mockResolvedValue({ count: 1 });
  mockDb.connectorSource.findFirst.mockResolvedValue(null);
  mockDb.document.findMany.mockResolvedValue([{ id: 'drive-doc-1' }, { id: 'drive-doc-2' }]);
  mockDb.document.updateMany.mockResolvedValue({ count: 2 });
});

test('deletes an idle connector and revokes its Drive mirror grants without deleting documents', async () => {
  await removeConnector().expect(204);

  expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  expect(mockDb.connectorSource.deleteMany).toHaveBeenCalledWith({
    where: { ...scope, OR: [{ lease_until: null }, { lease_until: { lte: expect.any(Date) } }] },
  });
  expect(mockDb.document.updateMany).toHaveBeenCalledWith({
    where: {
      source_acl_source_id: scope.id,
      department: { workspace: { id: tenant.workspace_id, org_id: tenant.org_id } },
    },
    data: {
      source_acl_identities: [], source_acl_expires_at: null, access_version: { increment: 1 },
    },
  });
  expect(mockDb.documentIndexOperation.upsert).toHaveBeenCalledTimes(2);
  const accessUpdates = mockDb.documentIndexOperation.upsert.mock.calls.map(([operation]) => operation);
  expect(accessUpdates.map(({ where }) => where.org_id_workspace_id_document_id.document_id))
    .toEqual(['drive-doc-1', 'drive-doc-2']);
  expect(accessUpdates.every(({ create, update }) => create.kind === 'Access' && update.kind === 'Access')).toBe(true);
  expect(sourceAclWhere({ drive_permission_id: 'reader' }).NOT.OR).toContainEqual({ source_acl_expires_at: null });
  expect(mockDb.document.deleteMany).not.toHaveBeenCalled();
  expect(mockDb.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      ...tenant, actor_id: user.id, action: 'connector.delete', resource_type: 'connector', resource_id: scope.id,
      metadata: { documents_retained: true, drive_mirrors: 2 },
    }),
  });
});

test('returns conflict without changing document grants if the connector has a live sync lease', async () => {
  mockDb.connectorSource.deleteMany.mockResolvedValue({ count: 0 });
  mockDb.connectorSource.findFirst.mockResolvedValue({ id: scope.id });

  await removeConnector().expect(409);

  expect(mockDb.connectorSource.findFirst).toHaveBeenCalledWith({ where: scope, select: { id: true } });
  expect(mockDb.document.updateMany).not.toHaveBeenCalled();
  expect(mockDb.auditLog.create).not.toHaveBeenCalled();
});

test('uses the same tenant scope to distinguish an unavailable connector from an active one', async () => {
  mockDb.connectorSource.deleteMany.mockResolvedValue({ count: 0 });

  await removeConnector().expect(404);

  expect(mockDb.connectorSource.findFirst).toHaveBeenCalledWith({ where: scope, select: { id: true } });
  expect(mockDb.document.updateMany).not.toHaveBeenCalled();
});

test.each([
  { scope: 'organization', permissions: [] },
  { scope: 'department', permissions: ['workspace:manage'] },
])('requires effective workspace management permission for a $scope role', async (role) => {
  mockPrisma.user.findUnique.mockResolvedValue({ ...user, role: { ...user.role, ...role } });

  await removeConnector().expect(403);

  expect(mockPrisma.$transaction).not.toHaveBeenCalled();
});
