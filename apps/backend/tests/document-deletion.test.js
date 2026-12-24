jest.mock('../src/utils/audit');
jest.mock('axios');
const mockDb = {
  document: { findFirst: jest.fn(), findUnique: jest.fn(), deleteMany: jest.fn() },
  connectorFile: { updateMany: jest.fn() },
  documentIndexOperation: {
    createMany: jest.fn(), upsert: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(),
    updateMany: jest.fn(), deleteMany: jest.fn(),
  },
  $transaction: jest.fn((callback) => callback(mockDb)),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));

const axios = require('axios');
const audit = require('../src/utils/audit');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

let deleteDocument;
let nextDocumentIndexOperation;
let storageDir;
let job;

beforeEach(() => {
  job = null;
  jest.clearAllMocks();
  const operations = mockDb.documentIndexOperation;
  operations.createMany.mockImplementation(async ({ data }) => {
    if (job) return { count: 0 };
    job = { ...data, storage_keys: [], available_at: new Date(0) };
    return { count: 1 };
  });
  operations.findUnique.mockImplementation(async () => job);
  operations.findFirst.mockImplementation(async () => job);
  operations.upsert.mockImplementation(async ({ create, update }) => {
    if (job) Object.assign(job, update);
    else job = { ...create, ...update };
    return job;
  });
  operations.updateMany.mockImplementation(async ({ data }) => {
    Object.assign(job, data);
    return { count: 1 };
  });
  operations.deleteMany.mockImplementation(async () => { job = null; });
  mockDb.document.deleteMany.mockResolvedValue({ count: 1 });
  mockDb.connectorFile.updateMany.mockResolvedValue({ count: 1 });
});

beforeAll(async () => {
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-document-deletion-'));
  const previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
  process.env.UPLOAD_STORAGE_DIR = storageDir;
  try {
    ({ deleteDocument, nextDocumentIndexOperation } = require('../src/controllers/ai.controller'));
  } finally {
    if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
    else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
  }
});

afterAll(async () => {
  await fs.rmdir(storageDir);
});

it.each(['request fails', 'operation is only acknowledged'])('retries visual-only cleanup when a Qdrant %s', async (failure) => {
  const textCollection = 'ekip_documents';
  const visualCollection = 'ekip_visual_documents';
  const maxsimCollection = 'ekip_visual_documents_maxsim';
  const remainingPoints = new Set([maxsimCollection]);
  let failMaxsimDeletion = true;

  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  axios.post.mockImplementation(async (url, { filter }) => {
    const [, collection, operation] = url.match(/\/collections\/([^/]+)\/points\/(scroll|delete)/);
    if (operation === 'scroll') {
      const points = remainingPoints.has(collection) ? [{ id: 'text-point' }] : [];
      return { data: { result: { points } } };
    }
    expect(filter.must).toContainEqual({ key: 'workspace_id', match: { value: 'workspace-1' } });
    if (collection === maxsimCollection && failMaxsimDeletion) {
      failMaxsimDeletion = false;
      if (failure === 'operation is only acknowledged') {
        return { data: { status: 'ok', result: { status: 'acknowledged' } } };
      }
      throw new Error('Transient Qdrant deletion failure');
    }
    remainingPoints.delete(collection);
    return { data: { status: 'ok', result: { status: 'completed' } } };
  });

  const req = {
    params: { id: 'document-1' },
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const firstResponse = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await deleteDocument(req, firstResponse);
  expect(firstResponse.status).toHaveBeenCalledWith(202);
  expect(firstResponse.json).toHaveBeenCalledWith({
    message: 'Document deleted', id: 'document-1', index_sync_pending: true,
  });
  expect(remainingPoints.has(textCollection)).toBe(false);
  expect(remainingPoints.has(visualCollection)).toBe(false);
  expect(remainingPoints.has(maxsimCollection)).toBe(true);

  job.available_at = new Date(0);
  expect(await nextDocumentIndexOperation()).toBe(true);
  expect(audit.log).toHaveBeenCalledTimes(1);
  expect(audit.log).toHaveBeenCalledWith(req, 'document.delete', { type: 'document', id: 'document-1', label: undefined });
  expect(remainingPoints.size).toBe(0);
});

it('denies deletion of a saved document when only stale vector metadata would allow it', async () => {
  mockDb.document.findUnique.mockResolvedValueOnce({ id: 'document-1' });
  const req = {
    params: { id: 'document-1' },
    user: { org_id: 'org-1', workspace_id: 'workspace-1', role_id: 'old-role', department_id: 'department-1' },
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await deleteDocument(req, res);
  expect(res.status).toHaveBeenCalledWith(404);
  expect(axios.post).not.toHaveBeenCalled();
  expect(mockDb.documentIndexOperation.createMany).not.toHaveBeenCalled();
});

it('does not use approved read requests to authorize document deletion', async () => {
  const requester = {
    org_id: 'org-1',
    workspace_id: 'workspace-1',
    department_id: 'department-1',
    role_id: 'reader-with-delete',
    role_scope: 'department',
    role_department_id: 'department-1',
    user_id: 'user-1',
    is_owner: false,
    permissions: ['documents:delete'],
  };
  mockDb.document.findFirst.mockResolvedValueOnce(null);
  mockDb.document.findUnique.mockResolvedValueOnce({ id: 'document-1' });
  const req = { params: { id: 'document-1' }, user: requester };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await deleteDocument(req, res);

  const where = mockDb.document.findFirst.mock.calls[0][0].where;
  expect(where.OR).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ access_requests: expect.anything() }),
  ]));
  expect(res.status).toHaveBeenCalledWith(404);
  expect(mockDb.documentIndexOperation.createMany).not.toHaveBeenCalled();
});

it('marks manually deleted connector files as suppressed', async () => {
  mockDb.document.findFirst.mockResolvedValueOnce({
    id: 'document-1',
    filename: 'policy.txt',
    status: 'Indexed',
    access_version: 1,
    storage_key: null,
    ingestion_job: null,
    index_cleanups: [],
  });
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  axios.post.mockResolvedValue({ data: { status: 'ok', result: { points: [] } } });
  const req = {
    params: { id: 'document-1' },
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await deleteDocument(req, res);

  expect(mockDb.connectorFile.updateMany).toHaveBeenCalledWith({
    where: { document_id: 'document-1' },
    data: { suppressed: true },
  });
});

it('deletes only the rendered pages of the authorized document', async () => {
  const visualDir = path.join(storageDir, 'visual');
  await fs.mkdir(visualDir);
  const pages = ['document-1_page1.jpg', 'document-1_page20.jpg', 'document-10_page1.jpg'];
  try {
    await Promise.all(pages.map((page) => fs.writeFile(path.join(visualDir, page), '')));
    axios.post.mockImplementation(async (url) => url.endsWith('/scroll')
      ? { data: { result: { points: [{ id: 'text-point' }] } } }
      : { data: { status: 'ok', result: { status: 'completed' } } });
    axios.get.mockResolvedValue({ data: { status: 'ok' } });
    const req = {
      params: { id: 'document-1' },
      user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

    await deleteDocument(req, res);

    expect(res.json).toHaveBeenCalledWith({ message: 'Document deleted', id: 'document-1' });
    expect(await fs.readdir(visualDir)).toEqual(['document-10_page1.jpg']);
  } finally {
    const remaining = await fs.readdir(visualDir);
    await Promise.all(remaining.map((page) => fs.unlink(path.join(visualDir, page))));
    await fs.rmdir(visualDir);
  }
});
