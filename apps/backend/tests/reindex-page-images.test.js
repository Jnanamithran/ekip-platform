jest.mock('axios');

const mockDocument = {
  findFirst: jest.fn(),
  updateMany: jest.fn(),
  update: jest.fn(),
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({ document: mockDocument })),
}));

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

beforeAll(async () => {
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-reindex-pages-'));
  visualDir = path.join(storageDir, 'visual');
  await fs.writeFile(path.join(storageDir, storageKey), 'PDF');
  const previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
  process.env.UPLOAD_STORAGE_DIR = storageDir;
  try {
    ({ reindexDocument } = require('../src/controllers/ai.controller'));
  } finally {
    if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
    else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
  }
});

beforeEach(async () => {
  jest.resetAllMocks();
  await fs.mkdir(visualDir);
  mockDocument.updateMany.mockResolvedValue({ count: 1 });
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
    storage_key: storageKey,
    filename: 'report.pdf',
    file_type: 'pdf',
    status: 'Indexed',
    index_version: oldVersion,
    allowed_roles: [{ role_id: 'role-1' }],
    department: { workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
  });
  let newPage;
  const laterPage = pageName(laterVersion);
  axios.post.mockImplementation(async (url, data) => {
    if (!url.endsWith('/ingest')) return { data: { status: 'ok' } };
    const [, version] = data.getBuffer().toString()
      .match(/name="index_version"\r\n\r\n([^\r\n]+)/);
    newPage = pageName(version);
    await fs.writeFile(path.join(visualDir, newPage), 'new image');
    expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
    if (outcome === 'ingest fails') throw new Error('Ingest failed after rendering');
    return { data: { status: 'Indexed', chunk_count: 2 } };
  });
  mockDocument.update.mockImplementation(async ({ data }) => {
    if (data.index_version && data.index_version !== oldVersion && data.status === 'Indexed') {
      expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
      if (outcome === 'publishing fails') throw new Error('Could not save index');
      // A later reindex may stage images as soon as this write releases the claim.
      await fs.writeFile(path.join(visualDir, laterPage), 'later image');
    }
  });

  const req = {
    params: { id },
    headers: {},
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await reindexDocument(req, res);

  if (outcome === 'reindex succeeds') {
    expect(res.status).not.toHaveBeenCalled();
    expect((await fs.readdir(visualDir)).sort()).toEqual([newPage, laterPage].sort());
  } else {
    expect(res.status).toHaveBeenCalledWith(500);
    const expectedPages = outcome === 'ingest fails' ? [oldPage] : [oldPage, newPage];
    expect((await fs.readdir(visualDir)).sort()).toEqual(expectedPages.sort());
    expect(await fs.readFile(path.join(visualDir, oldPage), 'utf8')).toBe('old image');
    expect(mockDocument.update).toHaveBeenLastCalledWith({
      where: { id },
      data: expect.objectContaining({ index_version: oldVersion }),
    });
  }
});
