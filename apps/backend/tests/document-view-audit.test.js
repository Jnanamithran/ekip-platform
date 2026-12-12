jest.mock('axios');
jest.mock('fs/promises', () => ({
  access: jest.fn(),
  readFile: jest.fn(),
}));

const mockPrisma = {
  document: { findFirst: jest.fn() },
  auditLog: { create: jest.fn() },
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const axios = require('axios');
const fs = require('fs/promises');
const { previewDocument, getDocumentPageImage } = require('../src/controllers/ai.controller');

const id = '809aca83-9192-4dec-a045-18f060c2413e';
const req = {
  params: { id, page_num: '3' },
  user: { user_id: 'reader', org_id: 'org', workspace_id: 'workspace', is_owner: true },
};

let res;
beforeEach(() => {
  jest.resetAllMocks();
  res = {
    set: jest.fn(),
    sendFile: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
});

function expectView(action, page) {
  expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
  expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      actor_id: 'reader',
      action,
      resource_type: 'document',
      resource_id: id,
      metadata: { page },
    }),
  });
}

test('records a generated preview as a whole-document view', async () => {
  const preview = { pages: [{ page: 1, text: 'Example' }] };
  mockPrisma.document.findFirst.mockResolvedValue({
    filename: 'example.docx', file_type: 'docx', storage_key: `${id}.docx`,
  });
  fs.readFile.mockResolvedValue(Buffer.from('example'));
  axios.post.mockResolvedValue({ data: preview });

  await previewDocument(req, res);

  expect(res.json).toHaveBeenCalledWith(preview);
  expectView('document.preview', null);
});

test.each([
  [previewDocument, 'document.preview', null],
  [getDocumentPageImage, 'document.page_image', 3],
])('records a completed file transfer for %s', async (handler, action, page) => {
  mockPrisma.document.findFirst.mockResolvedValue({
    id, filename: 'example.pdf', file_type: 'pdf', storage_key: `${id}.pdf`,
  });

  await handler(req, res);
  expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ 'Cache-Control': 'private, no-store' }));
  expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
  const [[, complete]] = res.sendFile.mock.calls;
  complete();

  expectView(action, page);
});

test('an unsuccessful file transfer does not record a view', async () => {
  mockPrisma.document.findFirst.mockResolvedValue({ id });

  await getDocumentPageImage(req, res);
  const [[, complete]] = res.sendFile.mock.calls;
  complete({ statusCode: 404 });

  expect(res.status).toHaveBeenCalledWith(404);
  expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
});

test.each([previewDocument, getDocumentPageImage])('does not audit an unavailable document in %s', async (handler) => {
  mockPrisma.document.findFirst.mockResolvedValue(null);

  await handler(req, res);

  expect(res.status).toHaveBeenCalledWith(404);
  expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
});
