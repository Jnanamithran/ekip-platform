process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.TOKEN_ENCRYPTION_KEY = '01'.repeat(32);
process.env.SQL_SOURCE_ALLOWED_HOSTS = 'db.example.test';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { encryptToken } = require('../src/utils/integrationSecurity');

const mockPrisma = {
  user: { findUnique: jest.fn() },
  dataSource: { findFirst: jest.fn(), updateMany: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('pg', () => ({ Client: jest.fn() }));

const app = require('../src/app');
const client = { connect: jest.fn(), query: jest.fn(), end: jest.fn() };
const user = {
  id: 'user-1',
  active: true,
  role: { permissions: ['workspace:manage'], scope: 'organization' },
  department: {
    workspace_id: 'ws-1',
    workspace: { org_id: 'org-1', organization: { owner_user_id: 'owner-1' } },
  },
};
const config = { host: 'db.example.test', port: 5432, database: 'reports', user: 'reader' };
const password = 'saved-password';
const source = { ...config, encrypted_password: encryptToken(password) };
const token = jwt.sign({ user_id: user.id }, process.env.JWT_SECRET);
const path = '/admin/data-sources/source-1/test-connection';

function testConnection() {
  return request(app).post(path).set('Authorization', `Bearer ${token}`);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(user);
  mockPrisma.dataSource.findFirst.mockResolvedValue(source);
  mockPrisma.dataSource.updateMany.mockResolvedValue({ count: 1 });
  Client.mockImplementation(() => client);
  client.connect.mockResolvedValue();
  client.query.mockImplementation(async (query) => ({
    rows: [query.includes('AS can_write')
      ? { can_write: false }
      : { can_bypass_rls: false }],
  }));
  client.end.mockResolvedValue();
});

test('opens the saved connection, verifies the role is read-only and closes the client', async () => {
  const res = await testConnection().send({ workspace_id: 'ws-2', host: 'other.test' });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true });
  expect(mockPrisma.dataSource.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 'source-1', workspace_id: 'ws-1' },
  }));
  expect(Client).toHaveBeenCalledWith(expect.objectContaining({
    ...config, password, connectionTimeoutMillis: 5000, query_timeout: 5000,
  }));
  expect(client.query).toHaveBeenCalledWith(expect.stringContaining('AS can_write'));
  expect(client.query).toHaveBeenCalledWith(expect.stringContaining('AS can_bypass_rls'));
  expect(client.end).toHaveBeenCalledTimes(1);
});

test('enforces the connector allowlist and uses verified TLS for approved hosts', async () => {
  const env = process.env;
  process.env = { ...env, SQL_SOURCE_ALLOWED_HOSTS: 'another-db.example.test', SQL_SOURCE_REQUIRE_TLS: 'true' };
  try {
    await testConnection().expect(403);
    expect(Client).not.toHaveBeenCalled();

    process.env.SQL_SOURCE_ALLOWED_HOSTS = config.host.toUpperCase();
    await testConnection().expect(200);
    expect(Client).toHaveBeenCalledWith(expect.objectContaining({ ssl: { rejectUnauthorized: true } }));
  } finally {
    process.env = env;
  }
});

test('rejects a writable role with instructions to use read-only credentials', async () => {
  client.query.mockResolvedValue({ rows: [{ can_write: true }] });

  const res = await testConnection();

  expect(res.status).toBe(422);
  expect(res.body).toEqual({
    success: false,
    code: 'DATA_SOURCE_ROLE_NOT_READ_ONLY',
    error: 'The database role has write privileges. Use a PostgreSQL role with read-only access.',
  });
  expect(client.end).toHaveBeenCalledTimes(1);
});

test('fails the connection check when PostgreSQL privileges cannot be verified', async () => {
  client.query.mockResolvedValue({ rows: [] });

  const res = await testConnection();

  expect(res.status).toBe(502);
  expect(res.body).toEqual({ success: false, error: 'Database test query failed' });
  expect(client.end).toHaveBeenCalledTimes(1);
});

test('rejects callers without workspace management permission', async () => {
  mockPrisma.user.findUnique.mockResolvedValue({ ...user, role: { permissions: [] } });

  const res = await testConnection();

  expect(res.status).toBe(403);
  expect(mockPrisma.dataSource.findFirst).not.toHaveBeenCalled();
  expect(Client).not.toHaveBeenCalled();
});

test('does not connect when the data source is outside the caller workspace', async () => {
  mockPrisma.dataSource.findFirst.mockResolvedValue(null);

  const res = await testConnection();

  expect(res.status).toBe(404);
  expect(Client).not.toHaveBeenCalled();
});

test('reports a stored credential error before opening a connection', async () => {
  mockPrisma.dataSource.findFirst.mockResolvedValue({ ...source, encrypted_password: 'invalid' });

  const res = await testConnection();

  expect(res.status).toBe(500);
  expect(res.body).toEqual({ error: 'Could not read saved data source credentials' });
  expect(Client).not.toHaveBeenCalled();
});

test.each([
  ['connect', '28P01', 'Database rejected the username or password'],
  ['connect', 'ECONNREFUSED', 'Database host refused the connection'],
  ['query', '57014', 'Database test query was canceled or timed out'],
])('reports a safe failure reason for %s error %s and closes the client', async (method, code, error) => {
  client[method].mockRejectedValue(Object.assign(new Error(password), { code }));

  const res = await testConnection();

  expect(res.status).toBe(502);
  expect(res.body).toEqual({ success: false, error });
  if (method === 'connect') expect(client.query).not.toHaveBeenCalled();
  expect(client.end).toHaveBeenCalledTimes(1);
});
