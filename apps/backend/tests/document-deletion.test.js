jest.mock('axios');
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({
    document: { findFirst: jest.fn().mockResolvedValue(null) },
  })),
}));

const axios = require('axios');
const { deleteDocument } = require('../src/controllers/ai.controller');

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
  expect(retryResponse.status).not.toHaveBeenCalled();
  expect(retryResponse.json).toHaveBeenCalledWith({ message: 'Document deleted', id: 'document-1' });
  expect(remainingPoints.size).toBe(0);
});
