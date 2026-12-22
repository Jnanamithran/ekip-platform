process.env.JWT_SECRET = 'data-source-test-jwt-secret-at-least-32-characters';
process.env.TOKEN_ENCRYPTION_KEY = 'ab'.repeat(32);
process.env.SQL_SOURCE_ALLOWED_HOSTS = 'postgres.example.test';

const request = require('supertest');
const { signAccessToken } = require('../src/utils/jwt');
const { decryptToken } = require('../src/utils/integrationSecurity');

const mockPrisma = {
  auditLog: { create: jest.fn() },
  user: { findUnique: jest.fn() },
  dataSource: { create: jest.fn(), findMany: jest.fn(), delete: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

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
    await request(app).delete(`${url}/source-1`).set('Authorization', authorization).expect(403);
    expect(mockPrisma.dataSource.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.create).not.toHaveBeenCalled();
    expect(mockPrisma.dataSource.delete).not.toHaveBeenCalled();
  }
);

test('requires authentication', async () => {
  await request(app).get(url).expect(401);
  await request(app).post(url).send(input).expect(401);
  await request(app).delete(`${url}/source-1`).expect(401);
});
