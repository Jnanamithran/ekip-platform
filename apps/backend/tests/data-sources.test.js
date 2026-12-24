process.env.JWT_SECRET = 'data-source-test-jwt-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.SQL_SOURCE_ALLOWED_HOSTS = 'postgres.example.test';

const request = require('supertest');
const { Client } = require('pg');
const { signAccessToken } = require('../src/utils/jwt');
const { decryptToken } = require('../src/utils/integrationSecurity');

const mockPrisma = {
  auditLog: { create: jest.fn() },
  user: { findUnique: jest.fn() },
  dataSource: {
    create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn(), delete: jest.fn(),
  },
  dataSourceTableGrant: { deleteMany: jest.fn() },
  dataSourceColumnGrant: { deleteMany: jest.fn() },
  dataSourceRowPolicy: { deleteMany: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('pg', () => ({ Client: jest.fn() }));

const app = require('../src/app');
const url = '/admin/data-sources';
const authorization = `Bearer ${signAccessToken({ user_id: 'user-1' })}`;
const input = {
  name: 'Reporting', host: 'postgres.example.test', port: 5432, database: 'reporting', user: 'reader',
  password: '  test db password  ',
};
const { password, ...connectionFields } = input;
const publicRecord = {
  id: 'source-1',
  workspace_id: 'workspace-1',
  ...connectionFields,
  authorization_mode: 'UNCONFIGURED',
  is_active: false,
  policy_version: 1,
  connection_verified_at: null,
};
const savedConnection = {
  name: publicRecord.name,
  host: publicRecord.host,
  port: publicRecord.port,
  database: publicRecord.database,
  user: publicRecord.user,
  policy_version: publicRecord.policy_version,
};
const client = { connect: jest.fn(), query: jest.fn(), end: jest.fn() };

function userWithRole(permissions, scope = 'organization') {
  return {
    id: 'user-1', active: true, department_id: 'department-1',
    role: { permissions, scope },
    department: {
      workspace_id: 'workspace-1',
      workspace: { org_id: 'org-1', organization: { owner_user_id: 'another-user' } },
    },
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(userWithRole(['workspace:manage']));
  Client.mockImplementation(() => client);
  client.connect.mockResolvedValue();
  client.query.mockImplementation(async (query) => ({
    rows: [query.includes('AS can_write')
      ? { can_write: false }
      : { can_bypass_rls: false }],
  }));
  client.end.mockResolvedValue();
});

test('creates a workspace data source with an encrypted password and returns public fields', async () => {
  mockPrisma.dataSource.create.mockResolvedValue(publicRecord);

  const response = await request(app).post(url).set('Authorization', authorization)
    .send({ ...input, workspace_id: 'other-workspace' }).expect(201);

  const [{ data, select }] = mockPrisma.dataSource.create.mock.calls[0];
  const { encrypted_password: ciphertext, ...storedFields } = data;
  expect(storedFields).toEqual({ workspace_id: 'workspace-1', ...connectionFields });
  expect(ciphertext).not.toContain(password);
  expect(decryptToken(ciphertext)).toBe(password);
  expect(Object.keys(select).sort()).toEqual(Object.keys(publicRecord).sort());
  expect(response.body).toEqual({ data_source: publicRecord });
});

test('lists only public fields in the authenticated workspace', async () => {
  mockPrisma.dataSource.findMany.mockResolvedValue([publicRecord]);

  const response = await request(app).get(url).set('Authorization', authorization)
    .query({ workspace_id: 'other-workspace' }).expect(200);

  const [{ where, select }] = mockPrisma.dataSource.findMany.mock.calls[0];
  expect(where).toEqual({ workspace_id: 'workspace-1' });
  expect(Object.keys(select).sort()).toEqual(Object.keys(publicRecord).sort());
  expect(response.body).toEqual({ data_sources: [publicRecord] });
});

test('renames a data source without changing its credentials or access policies', async () => {
  const updated = { ...publicRecord, name: 'Updated Reporting' };
  mockPrisma.dataSource.findFirst.mockResolvedValue(savedConnection);
  mockPrisma.dataSource.update.mockResolvedValue(updated);

  const response = await request(app).patch(`${url}/source-1`).set('Authorization', authorization)
    .send({ name: updated.name }).expect(200);

  expect(mockPrisma.dataSource.update).toHaveBeenCalledWith({
    where: {
      id: 'source-1',
      workspace_id: 'workspace-1',
      workspace: { org_id: 'org-1' },
      name: publicRecord.name,
      policy_version: publicRecord.policy_version,
    },
    data: { name: updated.name },
    select: expect.objectContaining({ id: true, name: true, workspace_id: true }),
  });
  expect(mockPrisma.dataSource.update.mock.calls[0][0].select).not.toHaveProperty('encrypted_password');
  expect(mockPrisma.dataSourceTableGrant.deleteMany).not.toHaveBeenCalled();
  expect(mockPrisma.dataSourceColumnGrant.deleteMany).not.toHaveBeenCalled();
  expect(mockPrisma.dataSourceRowPolicy.deleteMany).not.toHaveBeenCalled();
  expect(response.body).toEqual({ data_source: updated });
  expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      action: 'data_source.update',
      resource_type: 'data_source',
      resource_id: 'source-1',
      metadata: { resource_label: updated.name, changed_fields: ['name'] },
    }),
  });
});

test('validates, encrypts and rotates a password without returning or auditing its value', async () => {
  const newPassword = 'new database password';
  mockPrisma.dataSource.findFirst.mockResolvedValue(savedConnection);
  mockPrisma.dataSource.update.mockResolvedValue(publicRecord);

  const response = await request(app).patch(`${url}/source-1`).set('Authorization', authorization)
    .send({ name: publicRecord.name, password: newPassword }).expect(200);

  expect(Client).toHaveBeenCalledWith(expect.objectContaining({
    host: savedConnection.host,
    port: savedConnection.port,
    database: savedConnection.database,
    user: savedConnection.user,
    password: newPassword,
  }));
  const updateArgs = mockPrisma.dataSource.update.mock.calls[0][0];
  expect(updateArgs.data).toEqual({
    name: publicRecord.name,
    encrypted_password: expect.any(String),
    connection_verified_at: expect.any(Date),
    policy_version: { increment: 1 },
  });
  expect(decryptToken(updateArgs.data.encrypted_password)).toBe(newPassword);
  expect(JSON.stringify(response.body)).not.toContain(newPassword);
  expect(JSON.stringify(response.body)).not.toContain(updateArgs.data.encrypted_password);
  expect(JSON.stringify(mockPrisma.auditLog.create.mock.calls)).not.toContain(newPassword);
  expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      action: 'data_source.update',
      metadata: { resource_label: publicRecord.name, changed_fields: ['name', 'password'] },
    }),
  });
});

test('does not save or log a rejected replacement password', async () => {
  mockPrisma.dataSource.findFirst.mockResolvedValue(savedConnection);
  client.connect.mockRejectedValue(Object.assign(new Error(input.password), { code: '28P01' }));

  const response = await request(app).patch(`${url}/source-1`).set('Authorization', authorization)
    .send({ password: input.password }).expect(502);

  expect(response.body).toEqual({ success: false, error: 'Database rejected the username or password' });
  expect(JSON.stringify(response.body)).not.toContain(input.password);
  expect(mockPrisma.dataSource.update).not.toHaveBeenCalled();
  expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
});

test.each([
  {},
  { name: '   ' },
  { password: '' },
  { encrypted_password: 'plaintext' },
])('rejects invalid data-source edits before reading or writing credentials: %j', async (body) => {
  await request(app).patch(`${url}/source-1`).set('Authorization', authorization).send(body).expect(400);
  expect(mockPrisma.dataSource.findFirst).not.toHaveBeenCalled();
  expect(mockPrisma.dataSource.update).not.toHaveBeenCalled();
});

test('does not edit a data source outside the authenticated organization and workspace', async () => {
  mockPrisma.dataSource.findFirst.mockResolvedValue(null);

  await request(app).patch(`${url}/other-source`).set('Authorization', authorization)
    .send({ name: 'Changed' }).expect(404, { error: 'Data source not found' });

  expect(mockPrisma.dataSource.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: {
      id: 'other-source',
      workspace_id: 'workspace-1',
      workspace: { org_id: 'org-1' },
    },
  }));
  expect(mockPrisma.dataSource.update).not.toHaveBeenCalled();
  expect(Client).not.toHaveBeenCalled();
});

test('deletes and audits only the saved source in the authenticated workspace', async () => {
  mockPrisma.dataSource.delete.mockResolvedValue({ name: 'Reporting' });

  await request(app).delete(`${url}/source-1`).set('Authorization', authorization)
    .send({ workspace_id: 'other-workspace', org_id: 'other-org' }).expect(204);

  expect(mockPrisma.dataSource.delete).toHaveBeenCalledWith({
    where: { id: 'source-1', workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
    select: { name: true },
  });
  expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      action: 'data_source.delete',
      resource_type: 'data_source',
      resource_id: 'source-1',
      metadata: { resource_label: 'Reporting' },
    }),
  });
});

test('returns 404 when the source does not belong to the authenticated workspace', async () => {
  mockPrisma.dataSource.delete.mockRejectedValue({ code: 'P2025' });

  await request(app).delete(`${url}/other-source`).set('Authorization', authorization)
    .expect(404, { error: 'Data source not found' });

  expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
});

test.each([{}, { ...input, password: '' }, { ...input, port: 65536 }])(
  'rejects invalid input without writing credentials',
  async (body) => {
    await request(app).post(url).set('Authorization', authorization).send(body).expect(400);
    expect(mockPrisma.dataSource.create).not.toHaveBeenCalled();
  }
);

test('allows data_sources:manage for organization-scoped roles without workspace:manage', async () => {
  mockPrisma.user.findUnique.mockResolvedValue(userWithRole(['data_sources:manage']));
  mockPrisma.dataSource.findMany.mockResolvedValue([publicRecord]);

  const response = await request(app).get(url).set('Authorization', authorization).expect(200);
  expect(response.body).toEqual({ data_sources: [publicRecord] });
});

test.each([
  userWithRole([]),
  userWithRole(['workspace:manage'], 'department'),
  userWithRole(['data_sources:manage'], 'department'),
])(
  'requires organization-scoped data source or workspace management access',
  async (user) => {
    mockPrisma.user.findUnique.mockResolvedValue(user);
    await request(app).get(url).set('Authorization', authorization).expect(403);
    await request(app).post(url).set('Authorization', authorization).send(input).expect(403);
    await request(app).patch(`${url}/source-1`).set('Authorization', authorization).send({ name: 'Changed' }).expect(403);
    await request(app).delete(`${url}/source-1`).set('Authorization', authorization).expect(403);
    expect(mockPrisma.dataSource.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.create).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.update).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.delete).not.toHaveBeenCalled();
  }
);

test('requires authentication', async () => {
  await request(app).get(url).expect(401);
  await request(app).post(url).send(input).expect(401);
  await request(app).patch(`${url}/source-1`).send({ name: 'Changed' }).expect(401);
  await request(app).delete(`${url}/source-1`).expect(401);
});
