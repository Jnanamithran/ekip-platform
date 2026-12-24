jest.mock('../src/utils/audit');
jest.mock('axios');
jest.mock('fs/promises', () => ({
  access: jest.fn(),
  readFile: jest.fn().mockResolvedValue(Buffer.from('document content')),
  readdir: jest.fn().mockResolvedValue([]),
}));
jest.mock('@prisma/client', () => {
  const document = {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest.fn(),
  };
  const documentIngestJob = {
    upsert: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  let cleanup;
  const documentIndexCleanup = {
    create: jest.fn(({ data }) => { cleanup = { id: 'cleanup', ...data }; return cleanup; }),
    findFirst: jest.fn(() => cleanup),
    deleteMany: jest.fn(() => { cleanup = null; }),
  };
  const db = { document, documentIngestJob, documentIndexCleanup, $transaction: jest.fn((callback) => callback(db)) };
  return { PrismaClient: jest.fn(() => db) };
});

const axios = require('axios');
const audit = require('../src/utils/audit');
const { PrismaClient } = require('@prisma/client');
const { reindexDocument, nextDocumentIngestion } = require('../src/controllers/ai.controller');
const { document, documentIngestJob } = new PrismaClient();

const id = '2b459d55-2364-4905-bf9f-3a64d44e33b4';
const req = { params: { id }, headers: {}, user: { org_id: 'org-1', is_owner: true } };
const oldVersion = 'e9d6e93c-bc0b-4b54-a65f-a7bc6cd9392a';
let res;

beforeEach(() => {
  jest.clearAllMocks();
  res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  document.findFirst.mockResolvedValue({
    id,
    filename: 'document.txt',
    file_type: 'txt',
    storage_key: `${id}.txt`,
    status: 'Indexed',
    progress: 100,
    chunk_count: 5,
    index_version: oldVersion,
    versions: [{ number: 1 }],
    uploaded_by: 'user-1',
    department_id: 'department-1',
    allowed_roles: [{ role_id: 'role-1' }],
    department: { workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
  });
  document.findUnique.mockImplementation(() => document.findFirst());
  documentIngestJob.findFirst.mockResolvedValue({
    document_id: id, attempts: 2, previous_status: 'Indexed', previous_progress: 100,
  });
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
});

function mockIngest(response) {
  let version;
  const deletes = [];
  axios.post.mockImplementation(async (url, body) => {
    if (url.endsWith('/ingest')) {
      version = body.getBuffer().toString().match(/name="index_version"\r\n\r\n([^\r]+)/)[1];
      return response();
    }
    expect(version).toBeDefined();
    if (url.includes('/points/payload')) {
      expect(body).toEqual({
        payload: expect.objectContaining({ index_pending: false, allowed_role_ids: ['role-1'] }),
        filter: { must: [...documentScope(), { key: 'index_version', match: { value: version } }] },
      });
      expect(deletes).toHaveLength(0);
      return { data: { status: 'ok' } };
    }
    expect(url).toContain('/points/delete?wait=true');
    deletes.push(body.filter);
    return { data: { status: 'ok', result: { status: 'completed' } } };
  });
  return { deletes, version: () => version };
}

function documentScope() {
  return [
    { key: 'document_id', match: { value: id } },
    { key: 'org_id', match: { value: 'org-1' } },
  ];
}

test('deletes the previously active points only after publishing the replacement', async () => {
  const ingest = mockIngest(() => ({ data: { chunk_count: 7 } }));

  await reindexDocument(req, res);
  expect(axios.post).not.toHaveBeenCalled();
  await nextDocumentIngestion();

  expect(audit.log).toHaveBeenCalledWith(req, 'document.reindex', { type: 'document', id });

  expect(res.status).toHaveBeenCalledWith(202);
  expect(res.json).toHaveBeenCalledWith({ message: 'Re-index queued.', id });
  expect(ingest.version()).not.toBe(oldVersion);
  expect(ingest.deletes).toHaveLength(4);
  for (const filter of ingest.deletes) {
    expect(filter).toEqual({
      must: [...documentScope(), { key: 'index_version', match: { value: oldVersion } }],
    });
  }
  expect(document.updateMany).toHaveBeenLastCalledWith({
    where: expect.objectContaining({ id, status: 'Processing' }),
    data: expect.objectContaining({ index_version: ingest.version(), chunk_count: 7 }),
  });
});

test('does not use approved read requests to authorize document re-indexing', async () => {
  const requester = {
    ...req.user,
    workspace_id: 'workspace-1',
    is_owner: false,
    user_id: 'user-1',
    department_id: 'department-1',
    role_id: 'reader-with-reindex',
    role_scope: 'department',
    role_department_id: 'department-1',
    permissions: ['documents:reindex'],
  };
  document.findFirst.mockResolvedValueOnce(null);

  await reindexDocument({ ...req, user: requester }, res);

  const where = document.findFirst.mock.calls[0][0].where;
  expect(where.OR).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ access_requests: expect.anything() }),
  ]));
  expect(res.status).toHaveBeenCalledWith(404);
  expect(axios.post).not.toHaveBeenCalled();
});

test('a failed ingest deletes only points from the failed attempt and restores index metadata', async () => {
  const ingest = mockIngest(() => { throw new Error('Ingest failed'); });
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await reindexDocument(req, res);
    await nextDocumentIngestion();
  } finally {
    log.mockRestore();
  }

  expect(res.status).toHaveBeenCalledWith(202);
  expect(ingest.deletes).toHaveLength(4);
  for (const filter of ingest.deletes) {
    expect(filter).toEqual({
      must: [...documentScope(), { key: 'index_version', match: { value: ingest.version() } }],
    });
  }
  expect(document.update).toHaveBeenLastCalledWith({
    where: { id },
    data: expect.objectContaining({ progress: 100, status: 'Indexed' }),
  });
  expect(document.updateMany).toHaveBeenCalledTimes(1);
});
