process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.AI_SERVICE_API_KEY = 'test-service-key-12345678901234567890';
process.env.SQL_SOURCE_ALLOWED_HOSTS = 'db.example.test';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { encryptToken } = require('../src/utils/integrationSecurity');

const mockPrisma = {
  user: { findUnique: jest.fn() },
  dataSource: { findFirst: jest.fn(), updateMany: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('axios');

const app = require('../src/app');
const token = jwt.sign({ user_id: 'manager' }, process.env.JWT_SECRET);
const endpoint = '/admin/data-sources/source-1/schema';
const initial = { tables: [] };
const updated = { tables: [{ schema: 'public', name: 'orders' }] };
let source;

function schemaRequest(method = 'get', url = endpoint) {
  return request(app)[method](url).set('Authorization', `Bearer ${token}`);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'manager', active: true, department_id: 'dept-1', role_id: 'role-1',
    role: { name: 'Manager', permissions: ['workspace:manage'] },
    department: { workspace_id: 'ws-1', workspace: { org_id: 'org-1', organization: {} } },
  });
  source = {
    id: 'source-1', workspace_id: 'ws-1', host: 'db.example.test', port: 5432,
    database: 'sales', user: 'reader', encrypted_password: encryptToken('test-password'),
    schema_cache: null, schema_refreshed_at: null,
  };
  mockPrisma.dataSource.findFirst.mockImplementation(async ({ where }) =>
    source.id === where.id && source.workspace_id === where.workspace_id ? { ...source } : null);
  mockPrisma.dataSource.updateMany.mockImplementation(async ({ where, data }) => {
    if (source.id !== where.id || source.workspace_id !== where.workspace_id ||
        source.schema_refreshed_at !== where.schema_refreshed_at) return { count: 0 };
    Object.assign(source, data);
    return { count: 1 };
  });
});

test('fills an empty cache, serves cached reads, and replaces it on manual refresh', async () => {
  axios.post.mockResolvedValueOnce({ data: initial }).mockResolvedValueOnce({ data: updated });

  const first = await schemaRequest();
  expect(first.status).toBe(200);
  expect(first.body.schema).toEqual(initial);
  const cached = await schemaRequest();
  expect(cached.body).toEqual(first.body);
  expect(axios.post).toHaveBeenCalledTimes(1);

  const refresh = await schemaRequest('post', `${endpoint}/refresh`);
  expect(refresh.status).toBe(200);
  expect(refresh.body.schema).toEqual(updated);
  expect(Date.parse(refresh.body.refreshed_at)).toBeGreaterThan(Date.parse(first.body.refreshed_at));
  expect((await schemaRequest()).body).toEqual(refresh.body);
  expect(axios.post).toHaveBeenCalledTimes(2);
  expect(axios.post).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/data-sources\/introspect$/),
    { host: source.host, port: source.port, database: source.database, user: source.user, password: 'test-password' },
    expect.objectContaining({ headers: { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY } }),
  );
});

test('a failed refresh preserves the cached snapshot', async () => {
  source.schema_cache = initial;
  source.schema_refreshed_at = new Date('2026-12-09T00:00:00Z');
  axios.post.mockRejectedValueOnce(new Error('Database unavailable'));

  const res = await schemaRequest('post', `${endpoint}/refresh`);

  expect(res.status).toBe(502);
  expect(mockPrisma.dataSource.updateMany).not.toHaveBeenCalled();
  expect((await schemaRequest()).body.schema).toEqual(initial);
});

test('a source in another workspace cannot be read or refreshed', async () => {
  source.workspace_id = 'ws-2';

  expect((await schemaRequest()).status).toBe(404);
  expect((await schemaRequest('post', `${endpoint}/refresh`)).status).toBe(404);
  expect(axios.post).not.toHaveBeenCalled();
});
