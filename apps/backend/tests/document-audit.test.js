jest.mock('axios');
jest.mock('fs/promises', () => ({ mkdir: jest.fn(), writeFile: jest.fn() }));
jest.mock('../src/utils/audit');
jest.mock('../src/services/documentAuthorization', () => ({
  documentAccessWhere: jest.fn(),
  validateDocumentDepartment: jest.fn().mockResolvedValue({ departmentId: 'department' }),
  validateAllowedRoleIds: jest.fn().mockResolvedValue({ roleIds: ['role'] }),
}));
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => {
    const db = {
      document: {
        create: jest.fn(async ({ data }) => data),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({ id: 'document', department_id: 'department' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      documentRoleAccess: { deleteMany: jest.fn(), createMany: jest.fn() },
      documentIndexOperation: { upsert: jest.fn(), findUnique: jest.fn() },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async (operation) => typeof operation === 'function' && operation(db)),
    };
    return db;
  }),
}));

const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const audit = require('../src/utils/audit');
const { ingest, updateDocumentAccess } = require('../src/controllers/ai.controller');

const { document } = PrismaClient.mock.results.at(-1).value;
const user = { user_id: 'user', org_id: 'org', workspace_id: 'workspace', role_id: 'role' };

beforeEach(() => {
  jest.clearAllMocks();
  axios.post.mockResolvedValue({ data: { status: 'ok' } });
});

test('records the uploaded document ID when saving the durable job', async () => {
  document.findFirst.mockResolvedValueOnce(null);
  const req = {
    user,
    file: { originalname: 'document.txt', buffer: Buffer.from('content'), mimetype: 'text/plain' },
    body: {},
    headers: {},
  };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await ingest(req, res);

  const { id, ingestion_job } = document.create.mock.calls[0][0].data;
  expect(ingestion_job).toEqual({ create: {} });
  expect(res.status).toHaveBeenCalledWith(202);
  expect(axios.post).not.toHaveBeenCalled();
  expect(audit.log).toHaveBeenCalledTimes(1);
  expect(audit.log).toHaveBeenCalledWith(req, 'document.upload', { type: 'document', id });
});

test('records the document ID after updating access', async () => {
  const req = { user, params: { id: 'document' }, body: { allowed_role_ids: ['role'] } };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

  await updateDocumentAccess(req, res);

  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ updated: true }));
  expect(audit.log).toHaveBeenCalledTimes(1);
  expect(audit.log).toHaveBeenCalledWith(req, 'document.access.update', { type: 'document', id: 'document' });
});
