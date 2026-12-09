jest.mock('../src/utils/audit');
jest.mock('axios');
jest.mock('fs/promises', () => ({
  readFile: jest.fn().mockResolvedValue(Buffer.from('document content')),
  readdir: jest.fn().mockResolvedValue([]),
}));
jest.mock('@prisma/client', () => {
  const document = {
    findFirst: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => ({ document })) };
});

const axios = require('axios');
const audit = require('../src/utils/audit');
const { PrismaClient } = require('@prisma/client');
const { reindexDocument } = require('../src/controllers/ai.controller');
const { document } = new PrismaClient();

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
    uploaded_by: 'user-1',
    department_id: 'department-1',
    allowed_roles: [{ role_id: 'role-1' }],
    department: { workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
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
    expect(url).toContain('/points/delete?wait=true');
    deletes.push(body.filter);
    return { data: { status: 'ok' } };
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

  expect(audit.log).toHaveBeenCalledWith(req, 'document.reindex', { type: 'document', id });

  expect(res.json).toHaveBeenCalledWith({ message: 'Re-indexing complete.', id });
  expect(ingest.version()).not.toBe(oldVersion);
  expect(ingest.deletes).toHaveLength(3);
  for (const filter of ingest.deletes) {
    expect(filter).toEqual({
      must: [...documentScope(), { key: 'index_version', match: { value: oldVersion } }],
    });
  }
  expect(document.update).toHaveBeenLastCalledWith({
    where: { id },
    data: expect.objectContaining({ index_version: ingest.version(), chunk_count: 7 }),
  });
});

test('a failed ingest deletes only points from the failed attempt and restores index metadata', async () => {
  const ingest = mockIngest(() => { throw new Error('Ingest failed'); });
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await reindexDocument(req, res);
  } finally {
    log.mockRestore();
  }

  expect(res.status).toHaveBeenCalledWith(500);
  expect(ingest.deletes).toHaveLength(3);
  for (const filter of ingest.deletes) {
    expect(filter).toEqual({
      must: [...documentScope(), { key: 'index_version', match: { value: ingest.version() } }],
    });
  }
  expect(document.update).toHaveBeenCalledTimes(1);
  expect(document.update).toHaveBeenCalledWith({
    where: { id },
    data: expect.objectContaining({ index_version: oldVersion, chunk_count: 5, status: 'Indexed' }),
  });
});
