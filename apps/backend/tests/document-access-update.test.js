jest.mock('axios');
jest.mock('../src/utils/audit');

const mockPrisma = {
  document: { findFirst: jest.fn(), updateMany: jest.fn() },
  department: { findFirst: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  documentRoleAccess: { deleteMany: jest.fn(), createMany: jest.fn() },
  documentIndexOperation: {
    upsert: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(),
    updateMany: jest.fn(), deleteMany: jest.fn(),
  },
  $transaction: jest.fn(),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const axios = require('axios');
const { updateDocumentAccess, nextDocumentIndexOperation } = require('../src/controllers/ai.controller');

const access = { allowed_role_ids: ['retained'], department_id: 'new-department' };
const req = {
  params: { id: 'document-1' },
  user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  body: access,
};
let job;
let saved;

async function requestUpdate(body = access) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await updateDocumentAccess({ ...req, body }, res);
  return res;
}

beforeEach(() => {
  job = null;
  saved = {
    id: req.params.id, department_id: 'old-department', folder_id: 'old-folder', status: 'Indexed', access_version: 1,
  };
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  mockPrisma.department.findFirst.mockResolvedValue({ id: access.department_id });
  mockPrisma.organizationRole.findMany.mockResolvedValue([{ id: 'retained' }]);
  mockPrisma.document.findFirst.mockImplementation(async () => saved);
  mockPrisma.$transaction.mockImplementation(async (run) => run(mockPrisma));
  mockPrisma.document.updateMany.mockImplementation(async ({ data }) => {
    saved = { ...saved, ...data, access_version: 2, allowed_roles: [{ role_id: 'retained' }] };
    return { count: 1 };
  });
  const operations = mockPrisma.documentIndexOperation;
  operations.upsert.mockImplementation(async ({ create }) => { job = create; });
  operations.findUnique.mockImplementation(async () => job);
  operations.findFirst.mockImplementation(async () => job);
  operations.updateMany.mockImplementation(async ({ data }) => {
    Object.assign(job, data);
    return { count: 1 };
  });
  operations.deleteMany.mockImplementation(async () => { job = null; });
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('publishes only the saved access revision and retries a partial write in the worker', async () => {
  let failVisual = true;
  axios.post.mockImplementation(async (url, { payload, filter }) => {
    expect(saved.access_version).toBe(2);
    expect(payload).toEqual({ ...access, acl_revision: 2 });
    expect(filter).toEqual({
      must: [
        { key: 'document_id', match: { value: req.params.id } },
        { key: 'org_id', match: { value: req.user.org_id } },
        { key: 'workspace_id', match: { value: req.user.workspace_id } },
      ],
      should: [
        { is_empty: { key: 'acl_revision' } },
        { key: 'acl_revision', range: { lte: 2 } },
      ],
    });
    if (failVisual && url.includes('/ekip_visual_documents/')) throw new Error('Transient visual failure');
    return { data: { status: 'ok' } };
  });

  const res = await requestUpdate();
  expect(res.status).toHaveBeenCalledWith(202);
  expect(res.json).toHaveBeenCalledWith({ updated: true, ...access, index_sync_pending: true });
  expect(saved.folder_id).toBeNull();
  expect(axios.post).toHaveBeenCalledTimes(4);
  expect(job).toMatchObject({ document_id: req.params.id, kind: 'Access' });
  expect(job.available_at.getTime()).toBeGreaterThan(Date.now());
  expect(await nextDocumentIndexOperation()).toBe(false);
  expect(axios.post).toHaveBeenCalledTimes(4);

  failVisual = false;
  job.available_at = new Date(0);
  expect(await nextDocumentIndexOperation()).toBe(true);
  expect(axios.post).toHaveBeenCalledTimes(8);
  expect(job).toBeNull();
});

test('preserves the folder when changing grants without moving departments', async () => {
  axios.post.mockResolvedValue({ data: { status: 'ok' } });
  const res = await requestUpdate({ allowed_role_ids: access.allowed_role_ids });
  expect(res.json).toHaveBeenCalledWith({
    updated: true, allowed_role_ids: access.allowed_role_ids, department_id: 'old-department',
  });
  expect(saved.folder_id).toBe('old-folder');
});

test('does not write vectors when the database transaction fails', async () => {
  mockPrisma.$transaction.mockRejectedValueOnce(new Error('PostgreSQL unavailable'));
  const res = await requestUpdate();
  expect(res.status).toHaveBeenCalledWith(500);
  expect(axios.post).not.toHaveBeenCalled();
  expect(job).toBeNull();
  expect(saved.access_version).toBe(1);
});
