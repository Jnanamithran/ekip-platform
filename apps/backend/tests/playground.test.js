process.env.JWT_SECRET = 'playground-test-jwt-secret-long-enough';
process.env.AI_SERVICE_API_KEY = 'playground-test-service-key-long-enough';

const axios = require('axios');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const mockPrisma = {
  $transaction: jest.fn(),
  user: { findUnique: jest.fn() },
  department: { findFirst: jest.fn(), findMany: jest.fn() },
  organizationRole: { findFirst: jest.fn(), findMany: jest.fn() },
  document: { findMany: jest.fn() },
  retrievalTrace: {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    create: jest.fn().mockResolvedValue({ id: 'trace-1' }),
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn(),
  },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('axios');

const app = require('../src/app');
const TOKEN = jwt.sign({ user_id: 'admin', org_id: 'untrusted-org' }, process.env.JWT_SECRET);
const ROLE = { id: 'reader', scope: 'department', department_id: 'operations', name: 'Reader', is_owner: false };
const SELECTION = { role_id: 'reader', department_id: 'operations' };

function user(permissions) {
  return {
    id: 'admin', active: true, role_id: 'editor', department_id: 'operations',
    role: { id: 'editor', name: 'Editor', scope: 'organization', permissions, org_id: 'org', position: 2 },
    department: {
      workspace_id: 'main', workspace: { org_id: 'org', organization: { owner_user_id: 'owner' } },
    },
    authorized_departments: [{ department: { id: 'support', workspace_id: 'main', workspace: { org_id: 'org' } } }],
  };
}

function trace(doc = 'allowed') {
  const passage = { document_id: doc, chunk_id: 'c1', filename: 'allowed.txt', text: 'Scoped evidence' };
  return {
    stages: { dense: [passage], bm25: [], rrf: [passage], reranker: [passage] },
    prompt: { system: 'system', user: 'Scoped evidence' }, answer: 'Scoped evidence',
    sources: [{ document_id: doc }], context_document_versions: { allowed: 2 },
  };
}

function post(path, body) {
  return request(app).post(path).set('Authorization', `Bearer ${TOKEN}`).send(body);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.$transaction.mockImplementation((callback) => (
    Array.isArray(callback) ? Promise.all(callback) : callback(mockPrisma)
  ));
  mockPrisma.user.findUnique.mockResolvedValue(user(['documents:search', 'playground:run']));
  mockPrisma.organizationRole.findFirst.mockResolvedValue(ROLE);
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'operations' });
  mockPrisma.document.findMany.mockResolvedValue([{ id: 'allowed', access_version: 2 }]);
  mockPrisma.retrievalTrace.deleteMany.mockResolvedValue({ count: 0 });
  mockPrisma.retrievalTrace.create.mockResolvedValue({ id: 'trace-1' });
  mockPrisma.retrievalTrace.deleteMany.mockResolvedValue({ count: 0 });
  mockPrisma.retrievalTrace.create.mockResolvedValue({ id: 'trace-1' });
});

test('requires document search and a dedicated playground grant on all endpoints', async () => {
  await request(app).get('/ai/playground/options').expect(401);
  for (const permissions of [['documents:search'], ['playground:run'], ['documents:search', 'roles:manage']]) {
    mockPrisma.user.findUnique.mockResolvedValue(user(permissions));
    await request(app).get('/ai/playground/options').set('Authorization', `Bearer ${TOKEN}`).expect(403);
    await post('/ai/playground', { ...SELECTION, query: 'Question' }).expect(403);
    await post('/ai/playground/authorize-context', { ...SELECTION, document_ids: [] })
      .set('x-ekip-service-key', process.env.AI_SERVICE_API_KEY).expect(403);
  }
  expect(axios.post).not.toHaveBeenCalled();
});

test('withholds an in-flight trace after the playground grant is removed', async () => {
  axios.post.mockImplementationOnce(async () => {
    mockPrisma.user.findUnique.mockResolvedValue(user(['documents:search', 'roles:manage']));
    return { data: trace() };
  });
  const result = await post('/ai/playground', { ...SELECTION, query: 'Question' }).expect(409);
  expect(result.body).not.toHaveProperty('answer');
});

test('lists only selectable roles and limits departments to the caller workspace and grants', async () => {
  const departments = [{ id: 'operations', name: 'Operations' }];
  mockPrisma.department.findMany.mockResolvedValue(departments);
  mockPrisma.organizationRole.findMany.mockResolvedValue([ROLE]);
  await request(app).get('/ai/playground/options').set('Authorization', `Bearer ${TOKEN}`)
    .expect(200, { roles: [ROLE], departments });
  expect(mockPrisma.department.findMany.mock.calls[0][0].where).toEqual({
    workspace: { id: 'main', org_id: 'org' }, id: { in: ['operations', 'support'] },
  });
  expect(mockPrisma.organizationRole.findMany.mock.calls[0][0].where).toMatchObject({
    org_id: 'org', position: { lt: 2 }, scope_review_required: false,
    OR: [{ is_owner: false, permissions: { has: 'documents:search' } }],
    AND: [{ OR: [{ scope: 'organization' }, { scope: 'department', department_id: { in: ['operations'] } }] }],
  });
});

test('rejects inaccessible departments and owner simulation by a non-owner', async () => {
  await post('/ai/playground', { ...SELECTION, department_id: 'support', query: 'Question' }).expect(403);
  mockPrisma.organizationRole.findFirst.mockResolvedValueOnce({ ...ROLE, scope: 'organization' });
  mockPrisma.department.findFirst.mockResolvedValueOnce(null);
  await post('/ai/playground', { ...SELECTION, department_id: 'foreign', query: 'Question' }).expect(403);
  expect(mockPrisma.department.findFirst.mock.calls[0][0].where.AND[0]).toEqual({
    workspace: { id: 'main', org_id: 'org' }, id: { in: ['operations', 'support'] },
  });
  mockPrisma.organizationRole.findFirst.mockResolvedValue({ ...ROLE, is_owner: true, scope: 'organization' });
  await post('/ai/playground', { ...SELECTION, department_id: null, query: 'Question' }).expect(403);
  expect(axios.post).not.toHaveBeenCalled();
});

test('derives both scopes server-side and rechecks all trace document versions before release', async () => {
  axios.post.mockResolvedValue({ data: trace() });
  const result = await post('/ai/playground', {
    ...SELECTION, query: ' Question ', settings: { dense_weight: 1.5 }, rbac: { is_owner: true },
  }).expect(200).expect('Cache-Control', 'no-store');
  expect(result.body.context_document_versions).toBeUndefined();
  expect(result.body.answer).toBe('Scoped evidence');
  expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/playground$/), expect.objectContaining({
    query: 'Question', token: TOKEN, settings: { dense_weight: 1.5 },
    rbac: {
      org_id: 'org', workspace_id: 'main', role_id: 'reader', department_id: 'operations',
      department_ids: ['operations'], allowed_role_ids: ['reader'], is_owner: false,
    },
    caller_rbac: expect.objectContaining({ role_id: 'editor', department_ids: ['operations', 'support'] }),
  }), expect.any(Object));
  const { where } = mockPrisma.document.findMany.mock.calls[0][0];
  expect(where.id).toEqual({ in: ['allowed'] });
  expect(where.AND).toEqual([
    expect.objectContaining({ department_id: { in: ['operations', 'support'] } }),
    expect.objectContaining({ department_id: { in: ['operations'] } }),
  ]);
  expect(where.AND.map((policy) => policy.OR[0].allowed_roles.some.role_id)).toEqual(['editor', 'reader']);
});

test('rejects extra documents in a trace and withholds a trace when access versions change', async () => {
  axios.post.mockResolvedValueOnce({ data: trace('restricted') });
  const invalid = await post('/ai/playground', { ...SELECTION, query: 'Question' }).expect(502);
  expect(invalid.body).not.toHaveProperty('prompt');
  axios.post.mockResolvedValueOnce({ data: trace() });
  mockPrisma.document.findMany.mockResolvedValueOnce([{ id: 'allowed', access_version: 3 }]);
  const changed = await post('/ai/playground', { ...SELECTION, query: 'Question' }).expect(409);
  expect(changed.body).not.toHaveProperty('stages');
});

test('verifies the service key and returns only the access overlap on internal callbacks', async () => {
  const payload = { ...SELECTION, document_ids: ['allowed', 'restricted'] };
  await post('/ai/playground/authorize-context', payload).expect(401);
  await post('/ai/playground/authorize-context', payload).set('x-ekip-service-key', process.env.AI_SERVICE_API_KEY)
    .expect(200, { documents: { allowed: 2 } });
  const [{ where }] = mockPrisma.document.findMany.mock.calls[0];
  expect(where.id.in).toEqual(['allowed', 'restricted']);
  expect(where.AND.map((policy) => policy.OR[0].allowed_roles.some.role_id)).toEqual(['editor', 'reader']);
});
