jest.mock('axios');

const mockDocument = {
  findFirst: jest.fn(),
  findUnique: jest.fn(),
  updateMany: jest.fn(),
  update: jest.fn(),
};
jest.mock('@prisma/client', () => {
  let cleanup;
  const db = {
    document: mockDocument,
    documentIngestJob: { upsert: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
    documentIndexCleanup: {
      create: jest.fn(({ data }) => { cleanup = { id: 'cleanup', ...data }; return cleanup; }),
      findFirst: jest.fn(() => cleanup),
      deleteMany: jest.fn(() => { cleanup = null; }),
    },
    $transaction: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => db) };
});

const axios = require('axios');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const id = '809aca83-9192-4dec-a045-18f060c2413e';
const previousVersion = '53d024b8-fc11-4acf-b5c1-13b70146ca51';
const laterVersion = '4a21fb30-504b-4ff8-b605-f2b7a3cf3688';
const storageKey = `${id}.pdf`;
const pageName = (version) => `${id}${version ? `_${version}` : ''}_page1.jpg`;
let storageDir;
let visualDir;
let reindexDocument;
let nextDocumentIngestion;
let db;

beforeAll(async () => {
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-reindex-pages-'));
  visualDir = path.join(storageDir, 'visual');
  await fs.writeFile(path.join(storageDir, storageKey), 'PDF');
  const previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
  process.env.UPLOAD_STORAGE_DIR = storageDir;
  try {
    ({ reindexDocument, nextDocumentIngestion } = require('../src/controllers/ai.controller'));
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient();
  } finally {
    if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
    else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
  }
});

beforeEach(async () => {
  jest.clearAllMocks();
  await fs.mkdir(visualDir);
  mockDocument.updateMany.mockResolvedValue({ count: 1 });
  db.$transaction.mockImplementation((callback) => callback(db));
  db.documentIngestJob.updateMany.mockResolvedValue({ count: 1 });
  db.documentIngestJob.findFirst.mockResolvedValue({
    document_id: id, attempts: 2, previous_status: 'Indexed', previous_progress: 100,
  });
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
});

afterEach(async () => {
  await fs.rm(visualDir, { recursive: true, force: true });
});

afterAll(async () => {
  await fs.rm(storageDir, { recursive: true, force: true });
});

test.each([
  ['ingest fails', null],
  ['publishing fails', previousVersion],
  ['reindex succeeds', previousVersion],
  ['reindex succeeds', null],
])('%s with previous version %s', async (outcome, oldVersion) => {
  const oldPage = pageName(oldVersion);
  await fs.writeFile(path.join(visualDir, oldPage), 'old image');
  mockDocument.findFirst.mockResolvedValue({
    id,
    storage_key: storageKey,
    filename: 'report.pdf',
    file_type: 'pdf',
    status: 'Indexed',
    index_version: oldVersion,
    versions: [{ number: 1 }],
    allowed_roles: [{ role_id: 'role-1' }],
    department: { workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
  });
  mockDocument.findUnique.mockImplementation(() => mockDocument.findFirst());
  let newVersion;
  const vectorDeletes = [];
  const laterPage = pageName(laterVersion);
  axios.post.mockImplementation(async (url, data) => {
    if (!url.endsWith('/ingest')) {
      if (url.includes('/points/delete')) {
        vectorDeletes.push(data.filter);
        return { data: { status: 'ok', result: { status: 'completed' } } };
      }
      return { data: { status: 'ok' } };
    }
    newVersion = data.getBuffer().toString().match(/name="index_version"\r\n\r\n([^\r\n]+)/)[1];
    const newPage = pageName(newVersion);
    await fs.writeFile(path.join(visualDir, newPage), 'new image');
    expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
    if (outcome === 'ingest fails') throw new Error('Ingest failed after rendering');
    return { data: { status: 'Indexed', chunk_count: 2 } };
  });
  mockDocument.updateMany.mockImplementation(async ({ data }) => {
    if (data.index_version && data.index_version !== oldVersion && data.status === 'Indexed') {
      expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
      expect(vectorDeletes).toHaveLength(0);
      if (outcome === 'publishing fails') throw new Error('Could not save index');
      // A later reindex may stage images as soon as this write releases the claim.
      await fs.writeFile(path.join(visualDir, laterPage), 'later image');
    }
    return { count: 1 };
  });

  const req = {
    params: { id },
    headers: {},
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await reindexDocument(req, res);
  expect(res.status).toHaveBeenCalledWith(202);
  await nextDocumentIngestion();

  const deletedVersion = outcome === 'reindex succeeds' ? oldVersion : newVersion;
  const versionCondition = { key: 'index_version', match: { value: deletedVersion || id } };
  expect(vectorDeletes).toHaveLength(3);
  for (const filter of vectorDeletes) {
    expect(filter).toEqual({
      must: [
        { key: 'document_id', match: { value: id } },
        { key: 'org_id', match: { value: 'org-1' } },
        ...(deletedVersion == null ? [] : [versionCondition]),
      ],
      ...(deletedVersion == null ? { should: [{ is_empty: { key: 'index_version' } }, versionCondition] } : {}),
    });
  }

  if (outcome === 'reindex succeeds') {
    expect((await fs.readdir(visualDir)).sort()).toEqual([pageName(newVersion), laterPage].sort());
  } else {
    expect(await fs.readdir(visualDir)).toEqual([oldPage]);
    expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
    expect(mockDocument.update).toHaveBeenLastCalledWith({
      where: { id },
      data: expect.objectContaining({ status: 'Indexed', progress: 100 }),
    });
  }
});
