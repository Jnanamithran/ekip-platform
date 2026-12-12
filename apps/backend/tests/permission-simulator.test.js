process.env.JWT_SECRET = 'permission-simulator-test-jwt-secret-long';
process.env.AI_SERVICE_API_KEY = 'permission-simulator-test-service-key';

const axios = require('axios');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const mockPrisma = {
  user: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
  department: { findFirst: jest.fn(), findMany: jest.fn() },
  organizationRole: { findFirst: jest.fn(), findMany: jest.fn() },
  document: { findMany: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('axios');

const app = require('../src/app');
const token = jwt.sign({ user_id: 'operator', org_id: 'untrusted' }, process.env.JWT_SECRET);
const PATH = '/ai/permission-simulator';
const USER_SELECTION = { kind: 'user', user_id: 'reader' };
const ROLE_SELECTION = { kind: 'role', role_id: 'auditor-role', department_id: 'ops' };

function member(id, role, permissions, grants = [], position = 1) {
  return {
    id, email: `${id}@example.test`, active: true, role_id: role, department_id: 'ops',
    role: { id: role, name: role, scope: 'organization', permissions, org_id: 'org', position },
    department: {
      name: 'Operations', workspace_id: 'workspace',
      workspace: { org_id: 'org', organization: { owner_user_id: 'owner' } },
    },
    authorized_departments: grants.map(([departmentId, workspaceId]) => ({
      department: { id: departmentId, workspace_id: workspaceId, workspace: { org_id: 'org' } },
    })),
  };
}

const admin = member('operator', 'admin-role', ['documents:search', 'permissions:simulate_users', 'permissions:simulate_roles'],
  [['finance', 'workspace'], ['support', 'workspace']], 3);
const reader = member('reader', 'reader-role', ['documents:search'], [['finance', 'workspace'], ['outside', 'foreign']]);

function document(id, departmentId = 'ops', count = 2) {
  return {
    id, filename: `${id}.txt`, department_id: departmentId, department: { name: departmentId },
    status: 'Indexed', chunk_count: count,
  };
}

function candidate(id) {
  return {
    chunk_id: `chunk-${id}`, document_id: id, filename: 'stale-name.txt', page_num: 1,
    sheet_name: null, text: `evidence-${id}`, score: 0.02,
  };
}

function run(selection, fields = {}) {
  return request(app).post(PATH).set('Authorization', `Bearer ${token}`)
    .send({ selection, query: ' Which report is available? ', ...fields });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.user.findUnique.mockResolvedValue(admin);
  mockPrisma.user.findFirst.mockResolvedValue(reader);
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'ops' });
  mockPrisma.$transaction.mockImplementation((callback) => callback(mockPrisma));
  mockPrisma.document.findMany.mockResolvedValue([]);
  axios.post.mockResolvedValue({ data: { chunks: [] } });
});

test('simulates effective user grants and reveals exclusions only for caller-readable documents', async () => {
  const visible = [document('yes', 'finance'), document('dept', 'support'), document('grant'), document('not-indexed', 'ops', 0)];
  mockPrisma.document.findMany.mockResolvedValueOnce(visible)
    .mockResolvedValueOnce([visible[0], visible[3], document('off-page')]);
  axios.post.mockResolvedValue({ data: { chunks: ['yes', 'not-indexed', 'hidden', 'off-page'].map(candidate) } });
  const result = await run(USER_SELECTION, { caller_rbac: { is_owner: true } }).expect(200).expect('Cache-Control', 'no-store');
  expect(result.body.documents.map(({ id, eligible }) => [id, eligible])).toEqual([
    ['yes', true], ['dept', false], ['grant', false], ['not-indexed', false],
  ]);
  expect(result.body.documents[1].reason).toMatch(/department/);
  expect(result.body.documents[2].reason).toMatch(/inherited folder permissions/);
  expect(result.body.documents[3].reason).toMatch(/indexed text chunks/);
  expect(result.body.chunks.map(({ document_id, filename }) => [document_id, filename])).toEqual([
    ['yes', 'yes.txt'], ['off-page', 'off-page.txt'],
  ]);
  expect(result.text).not.toMatch(/hidden|evidence-not-indexed|stale-name|answer/);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/permission-simulator\/retrieve$/), {
    query: 'Which report is available?',
    rbac: expect.objectContaining({ org_id: 'org', workspace_id: 'workspace', department_ids: ['ops', 'finance'], role_id: 'reader-role' }),
    caller_rbac: expect.objectContaining({ role_id: 'admin-role', is_owner: false }),
    token: expect.any(String), versioned_search: true,
  }, expect.any(Object));
  const [list, grant] = mockPrisma.document.findMany.mock.calls.map(([query]) => query.where);
  expect(list.department.workspace).toEqual({ id: 'workspace', org_id: 'org' });
  expect(list.OR[0].allowed_roles.some.role_id).toBe('admin-role');
  expect(grant.AND.map((filter) => filter.OR[1].folder.allowed_roles.some.role_id)).toEqual(['admin-role', 'reader-role']);
  expect(mockPrisma.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'RepeatableRead' });
});

test('explains a role without search permission with zero AI requests', async () => {
  mockPrisma.organizationRole.findFirst.mockResolvedValue({
    id: 'auditor-role', name: 'Auditor', is_owner: false, scope: 'organization', department_id: null, permissions: [],
  });
  mockPrisma.document.findMany.mockResolvedValue([document('visible')]);
  const result = await run(ROLE_SELECTION).expect(200);
  expect(result.body.chunks).toEqual([]);
  expect(result.body.documents[0]).toMatchObject({ eligible: false, reason: 'The selected role lacks document search permission.' });
  expect(axios.post).not.toHaveBeenCalled();
});

test('runs a department-scoped role query with the role department', async () => {
  mockPrisma.organizationRole.findFirst.mockResolvedValue({
    id: 'auditor-role', name: 'Auditor', is_owner: false, scope: 'department',
    department_id: 'finance', permissions: ['documents:search'],
  });
  mockPrisma.department.findFirst.mockResolvedValue({ id: 'finance' });
  const finance = document('finance-doc', 'finance');
  mockPrisma.document.findMany.mockResolvedValueOnce([finance, document('ops-doc')]).mockResolvedValueOnce([finance]);
  axios.post.mockResolvedValue({ data: { chunks: [candidate('finance-doc')] } });
  const result = await run({ ...ROLE_SELECTION, department_id: 'finance' }).expect(200);
  expect(axios.post.mock.calls[0][1].rbac).toMatchObject({
    role_id: 'auditor-role', department_id: 'finance', department_ids: ['finance'],
  });
  expect(result.body.documents.map(({ eligible }) => eligible)).toEqual([true, false]);
  expect(result.body.chunks[0].document_id).toBe('finance-doc');
});

test('limits target selection to the assigned simulation permission and current workspace', async () => {
  mockPrisma.user.findUnique.mockResolvedValue({
    ...admin, role: { ...admin.role, permissions: ['documents:search', 'permissions:simulate_roles'] },
  });
  await run(USER_SELECTION).expect(403);
  expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
  mockPrisma.user.findUnique.mockResolvedValue(admin);
  mockPrisma.user.findFirst.mockResolvedValue(null);
  await run({ kind: 'user', user_id: 'foreign-user' }).expect(403);
  const [{ where }] = mockPrisma.user.findFirst.mock.calls[0];
  expect(where.department.workspace).toEqual({ id: 'workspace', org_id: 'org' });
  expect(where.department.id).toEqual({ in: ['ops', 'finance', 'support'] });
  expect(axios.post).not.toHaveBeenCalled();
});

test('gives only user options to a caller with the user simulation grant', async () => {
  mockPrisma.user.findUnique.mockResolvedValue({
    ...admin, role: { ...admin.role, permissions: ['documents:search', 'permissions:simulate_users'] },
  });
  mockPrisma.user.findMany.mockResolvedValue([{ id: 'reader', email: reader.email, active: true }]);
  const result = await request(app).get(`${PATH}/options`).query({ user_query: 'reader' })
    .set('Authorization', `Bearer ${token}`).expect(200);
  expect(result.body).toMatchObject({ roles: [], can_simulate_roles: false, can_simulate_users: true });
  expect(mockPrisma.user.findMany.mock.calls[0][0].where.email).toEqual({ contains: 'reader', mode: 'insensitive' });
  expect(mockPrisma.organizationRole.findMany).not.toHaveBeenCalled();
  await run(ROLE_SELECTION).expect(403);
  expect(axios.post).not.toHaveBeenCalled();
});

test('requires document search and a dedicated simulator grant', async () => {
  for (const permissions of [
    ['documents:search', 'roles:manage', 'users:manage'],
    ['permissions:simulate_roles', 'permissions:simulate_users'],
  ]) {
    mockPrisma.user.findUnique.mockResolvedValue({ ...admin, role: { ...admin.role, permissions } });
    await request(app).get(`${PATH}/options`).set('Authorization', `Bearer ${token}`).expect(403);
    await run(ROLE_SELECTION).expect(403);
    await run(USER_SELECTION).expect(403);
  }
  expect(axios.post).not.toHaveBeenCalled();
});

test('withholds a result if the caller loses access during retrieval', async () => {
  axios.post.mockImplementationOnce(async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...admin, active: false });
    return { data: { chunks: [candidate('allowed')] } };
  });
  const result = await run(USER_SELECTION).expect(409);
  expect(result.body).not.toHaveProperty('documents');
  expect(result.body).not.toHaveProperty('chunks');
  expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
});

test('withholds an in-flight user simulation when the user grant is removed', async () => {
  axios.post.mockImplementationOnce(async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...admin, role: { ...admin.role, permissions: ['documents:search', 'permissions:simulate_roles'] },
    });
    return { data: { chunks: [candidate('allowed')] } };
  });
  const result = await run(USER_SELECTION).expect(409);
  expect(result.body).not.toHaveProperty('chunks');
});
