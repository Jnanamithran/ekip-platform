const express = require('express');
const request = require('supertest');

const mockDb = {
  department: { findFirst: jest.fn() },
  organizationRole: { findFirst: jest.fn() },
  federatedIdentity: { create: jest.fn(), findFirst: jest.fn() },
  user: { update: jest.fn() },
  refreshToken: { deleteMany: jest.fn() },
  auditLog: { create: jest.fn() },
  $transaction: jest.fn((operation) => operation(mockDb)),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));

const scim = require('../src/routes/scim.routes');
const { roleForGroups, scopedRole } = require('../src/services/federation');
const connection = {
  protocol: 'oidc', orgId: 'org', workspaceId: 'workspace', departmentId: 'dept', defaultRoleId: 'reader',
  scimTokenEnv: 'EKIP_TEST_SCIM_TOKEN', groupRoles: { 'policy-review': 'reviewer' },
};
const key = 'scim-test-bearer-secret-at-least-32-characters';
const base = '/scim/v2/org-login/Users';
const app = express();
app.use(express.json());
app.use('/scim/v2', scim);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.EKIP_TEST_SCIM_TOKEN = key;
  process.env.EKIP_SSO_CONNECTIONS = JSON.stringify({ 'org-login': connection });
});

afterEach(() => {
  delete process.env.EKIP_TEST_SCIM_TOKEN;
  delete process.env.EKIP_SSO_CONNECTIONS;
});

test('provisions a tenant-bound account by immutable IdP subject without linking an existing email', async () => {
  mockDb.department.findFirst.mockResolvedValue({ id: 'dept' });
  mockDb.organizationRole.findFirst.mockResolvedValue({ id: 'reader' });
  mockDb.federatedIdentity.create.mockResolvedValue({
    user_id: 'new-user', subject: 'opaque-idp-id', user: { email: 'person@example.test', active: true },
  });
  const response = await request(app).post(base).set('Authorization', 'Bearer ' + key)
    .set('Content-Type', 'application/scim+json').send(JSON.stringify({
      userName: 'PERSON@example.test', externalId: 'opaque-idp-id', active: true,
    }));
  expect(response.status).toBe(201);
  expect(response.body).toMatchObject({ id: 'new-user', externalId: 'opaque-idp-id', active: true });
  expect(mockDb.federatedIdentity.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ connection: 'org-login', subject: 'opaque-idp-id',
      user: { create: expect.objectContaining({ role_id: 'reader', department_id: 'dept' }) } }),
  }));
  expect(mockDb.auditLog.create).toHaveBeenCalledTimes(1);
});

test('deprovisioning advances the session revision and removes refresh tokens', async () => {
  mockDb.federatedIdentity.findFirst.mockResolvedValue({
    user_id: 'reader-1', subject: 'idp-user', user: { active: true },
  });
  mockDb.user.update.mockResolvedValue({ id: 'reader-1', active: false, session_version: 1 });
  const response = await request(app).delete(base + '/reader-1').set('Authorization', 'Bearer ' + key);
  expect(response.status).toBe(204);
  expect(mockDb.user.update).toHaveBeenCalledWith({
    where: { id: 'reader-1' }, data: { active: false, session_version: { increment: 1 } },
  });
  expect(mockDb.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { user_id: 'reader-1' } });
  expect(mockDb.federatedIdentity.findFirst.mock.calls[0][0].where.user).toMatchObject({
    department: { workspace: { id: 'workspace', org_id: 'org' } },
  });
});

test('SCIM PUT updates the username while preserving an omitted active status', async () => {
  mockDb.federatedIdentity.findFirst.mockResolvedValue({
    user_id: 'reader-1', subject: 'idp-user', user: { email: 'old@example.test', active: false },
  });
  mockDb.user.update.mockResolvedValue({ id: 'reader-1', email: 'new@example.test', active: false });
  const res = await request(app).put(base + '/reader-1').set('Authorization', 'Bearer ' + key)
    .send({ userName: 'new@example.test' }).expect(200);
  expect(res.body).toMatchObject({ userName: 'new@example.test', active: false });
  expect(mockDb.user.update).toHaveBeenCalledWith({
    where: { id: 'reader-1' }, data: { email: 'new@example.test', session_version: { increment: 1 } },
  });
});

test('rejects requests without the bearer credential for the configured tenant', async () => {
  const result = await request(app).get(base).set('Authorization', 'Bearer another-organization-wrong-32-character-key');
  expect(result.status).toBe(401);
  expect(mockDb.federatedIdentity.findFirst).not.toHaveBeenCalled();
});

test('maps exact group claims, returns to the default role when removed, and excludes owner roles', async () => {
  expect(roleForGroups(connection, ['policy-review'])).toBe('reviewer');
  expect(roleForGroups(connection, ['policy-review-copy'])).toBe('reader');
  expect(roleForGroups(connection, [])).toBe('reader');
  await scopedRole(mockDb, connection, 'reviewer');
  expect(mockDb.organizationRole.findFirst.mock.calls[0][0].where).toMatchObject({
    id: 'reviewer', org_id: 'org', is_owner: false, scope_review_required: false,
  });
});
