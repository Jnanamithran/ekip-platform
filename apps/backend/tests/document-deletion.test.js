jest.mock('../src/utils/audit');
jest.mock('axios');
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({
    document: { findFirst: jest.fn().mockResolvedValue(null) },
  })),
}));

const axios = require('axios');
const audit = require('../src/utils/audit');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

let deleteDocument;
let storageDir;

beforeAll(async () => {
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-document-deletion-'));
  const previousStorageDir = process.env.UPLOAD_STORAGE_DIR;
  process.env.UPLOAD_STORAGE_DIR = storageDir;
  try {
    ({ deleteDocument } = require('../src/controllers/ai.controller'));
  } finally {
    if (previousStorageDir === undefined) delete process.env.UPLOAD_STORAGE_DIR;
    else process.env.UPLOAD_STORAGE_DIR = previousStorageDir;
  }
});

afterAll(async () => {
  await fs.rmdir(storageDir);
});

it('retries visual cleanup using the text chunk when the Prisma row is missing', async () => {
  const textCollection = 'ekip_documents';
  const visualCollection = 'ekip_visual_documents';
  const maxsimCollection = 'ekip_visual_documents_maxsim';
  const remainingPoints = new Set([textCollection, visualCollection, maxsimCollection]);
  let failMaxsimDeletion = true;

  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  axios.post.mockImplementation(async (url) => {
    const [, collection, operation] = url.match(/\/collections\/([^/]+)\/points\/(scroll|delete)/);
    if (operation === 'scroll') {
      const points = remainingPoints.has(collection) ? [{ id: 'text-point' }] : [];
      return { data: { result: { points } } };
    }
    if (collection === maxsimCollection && failMaxsimDeletion) {
      failMaxsimDeletion = false;
      throw new Error('Transient Qdrant deletion failure');
    }
    remainingPoints.delete(collection);
    return { data: { status: 'ok' } };
  });

  const req = {
    params: { id: 'document-1' },
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const firstResponse = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const retryResponse = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await deleteDocument(req, firstResponse);
  expect(firstResponse.status).toHaveBeenCalledWith(500);
  expect(remainingPoints.has(textCollection)).toBe(true);
  expect(remainingPoints.has(visualCollection)).toBe(false);
  expect(remainingPoints.has(maxsimCollection)).toBe(true);

  await deleteDocument(req, retryResponse);
  expect(audit.log).toHaveBeenCalledTimes(1);
  expect(audit.log).toHaveBeenCalledWith(req, 'document.delete', { type: 'document', id: 'document-1', label: undefined });
  expect(retryResponse.status).not.toHaveBeenCalled();
  expect(retryResponse.json).toHaveBeenCalledWith({ message: 'Document deleted', id: 'document-1' });
  expect(remainingPoints.size).toBe(0);
});

it('deletes only the rendered pages of the authorized document', async () => {
  const visualDir = path.join(storageDir, 'visual');
  await fs.mkdir(visualDir);
  const pages = ['document-1_page1.jpg', 'document-1_page20.jpg', 'document-10_page1.jpg'];
  try {
    await Promise.all(pages.map((page) => fs.writeFile(path.join(visualDir, page), '')));
    axios.post.mockImplementation(async (url) => url.endsWith('/scroll')
      ? { data: { result: { points: [{ id: 'text-point' }] } } }
      : { data: { status: 'ok' } });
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
