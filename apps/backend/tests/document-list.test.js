jest.mock('axios');
jest.mock('@prisma/client', () => {
  const document = { findMany: jest.fn() };
  const documentIndexOperation = { findMany: jest.fn().mockResolvedValue([]) };
  return { PrismaClient: jest.fn(() => ({ document, documentIndexOperation })) };
});

const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { listDocuments } = require('../src/controllers/ai.controller');
const { document } = new PrismaClient();

test('lists only Qdrant documents with no corresponding database row as legacy', async () => {
  const savedDocument = {
    id: 'saved-page',
    filename: 'saved.pdf',
    file_type: 'pdf',
    storage_key: 'saved.pdf',
    department: { name: 'Finance' },
    allowed_roles: [{ role_id: 'finance' }],
  };
  const req = {
    query: {},
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  document.findMany
    .mockResolvedValueOnce([savedDocument])
    .mockResolvedValueOnce([
      { id: 'saved-page' }, { id: 'saved-other-page' }, { id: 'saved-outside-scope' },
    ]);
  axios.post.mockResolvedValue({
    data: {
      result: {
        points: [
          'saved-page', 'saved-other-page', 'saved-outside-scope', 'legacy', 'legacy',
        ].map((id) => ({ payload: { document_id: id, filename: `${id}.pdf`, file_type: 'pdf' } })),
        next_page_offset: null,
      },
    },
  });

  await listDocuments(req, res);

  expect(res.status).not.toHaveBeenCalled();
  expect(document.findMany).toHaveBeenNthCalledWith(2, {
    where: { id: { in: expect.arrayContaining(['saved-page', 'saved-other-page', 'saved-outside-scope', 'legacy']) } },
    select: { id: true },
  });
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    documents: [
      expect.objectContaining({
        id: 'saved-page',
        department_name: 'Finance',
        allowed_role_ids: ['finance'],
        preview_available: true,
      }),
      expect.objectContaining({ id: 'legacy', chunk_count: 2, preview_available: false }),
    ],
  }));
});

test('treats a missing Qdrant collection as an empty legacy index', async () => {
  document.findMany.mockReset().mockResolvedValue([]);
  axios.post.mockReset().mockRejectedValue({
    response: {
      status: 404,
      data: { status: { error: "Not found: Collection `ekip_documents_hybrid` doesn't exist!" } },
    },
  });
  const req = {
    query: {},
    user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  };
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };

  await listDocuments(req, res);

  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({
    documents: [],
    nextCursor: null,
  });
});
