const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const mockDb = {
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  document: { findFirst: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
  documentRoleAccess: { deleteMany: jest.fn(), createMany: jest.fn() },
  documentIngestJob: { upsert: jest.fn() },
  documentIndexOperation: { upsert: jest.fn() },
};

jest.mock('axios');
jest.mock('../src/utils/audit', () => ({ log: jest.fn() }));
jest.mock('../src/utils/logging', () => ({ logInternalError: jest.fn() }));
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));
jest.mock('../src/services/documentFolders', () => ({
  resolveDocumentFolder: jest.fn(async (_db, { roleIds }) => ({ folderId: null, roleIds })),
  lockDocumentFolders: jest.fn(),
}));
jest.mock('../src/services/documentAuthorization', () => ({
  documentAccessWhere: jest.fn(() => ({ source_acl_source_id: null })),
  qdrantAccessFilter: jest.fn(() => ({ must: [] })),
  validateDocumentDepartment: jest.fn(async () => ({ departmentId: 'department-1' })),
  validateAllowedRoleIds: jest.fn(async (_db, roleIds) => ({ roleIds })),
  getAuthorizedDocumentAccess: jest.fn(),
  effectiveDocumentRoles: jest.fn(),
}));
jest.mock('../src/services/documentIndexOperations', () => ({
  documentIndexScopeKey: jest.fn((user, id) => ({
    org_id: user.org_id, workspace_id: user.workspace_id, document_id: id,
  })),
  aclRevisionConditions: jest.fn(() => []),
  queueDocumentIndexOperation: jest.fn(),
  runDocumentIndexOperation: jest.fn().mockResolvedValue(false),
}));

const audit = require('../src/utils/audit');
const { documentAccessWhere } = require('../src/services/documentAuthorization');
const { queueDocumentIndexOperation, runDocumentIndexOperation } =
  require('../src/services/documentIndexOperations');

let ingestDocument;
let uploadDir;
let existingDocument;
const user = {
  user_id: 'owner-1',
  org_id: 'org-1',
  workspace_id: 'workspace-1',
  department_id: 'department-1',
  role_id: 'owner-role',
  is_owner: true,
  permissions: [],
};
const documentId = '11111111-1111-1111-1111-111111111111';

beforeAll(async () => {
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-upload-replacement-'));
  process.env.UPLOAD_STORAGE_DIR = uploadDir;
  ({ ingestDocument } = require('../src/controllers/ai.controller'));
});

afterAll(async () => {
  await fs.rm(uploadDir, { recursive: true, force: true });
  delete process.env.UPLOAD_STORAGE_DIR;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.$transaction.mockImplementation((callback) => callback(mockDb));
  mockDb.$queryRaw.mockResolvedValue([]);
  mockDb.document.updateMany.mockResolvedValue({ count: 1 });
  mockDb.documentRoleAccess.deleteMany.mockResolvedValue({ count: 1 });
  mockDb.documentRoleAccess.createMany.mockResolvedValue({ count: 1 });
  mockDb.documentIngestJob.upsert.mockResolvedValue({});
  mockDb.documentIndexOperation.upsert.mockResolvedValue({});
  runDocumentIndexOperation.mockResolvedValue(false);
  existingDocument = null;
  mockDb.document.findFirst.mockImplementation(async () => existingDocument);
  mockDb.document.findMany.mockResolvedValue([]);
});

test('requires explicit confirmation when a matching upload has different role grants', async () => {
  mockDb.document.findMany.mockResolvedValue([{ id: documentId }]);

  const result = await ingestDocument({
    user,
    buffer: Buffer.from('new content'),
    filename: 'policy.txt',
    allowedRoleIds: ['new-role'],
    departmentId: 'department-1',
  });

  expect(result).toEqual({
    status: 409,
    body: {
      error: 'A matching document already exists with different role grants. Confirm replacement to update its permissions.',
      code: 'DOCUMENT_REPLACEMENT_CONFIRMATION_REQUIRED',
      document_id: documentId,
    },
  });
  expect(mockDb.documentRoleAccess.deleteMany).not.toHaveBeenCalled();
  expect(queueDocumentIndexOperation).not.toHaveBeenCalled();
});

test('refuses to choose between multiple matching replacement candidates', async () => {
  mockDb.document.findMany.mockResolvedValue([{ id: documentId }, { id: '22222222-2222-2222-2222-222222222222' }]);

  const result = await ingestDocument({
    user,
    buffer: Buffer.from('new content'),
    filename: 'policy.txt',
    allowedRoleIds: ['new-role'],
    departmentId: 'department-1',
  });

  expect(result).toMatchObject({
    status: 409,
    body: { code: 'DOCUMENT_REPLACEMENT_AMBIGUOUS' },
  });
  expect(mockDb.documentRoleAccess.deleteMany).not.toHaveBeenCalled();
});

test('confirmed same-content replacement updates role grants and queues an index access update', async () => {
  const storageKey = `${documentId}.txt`;
  const sourcePath = path.join(uploadDir, storageKey);
  await fs.writeFile(sourcePath, 'same content');
  existingDocument = {
    id: documentId,
    department_id: 'department-1',
    folder_id: null,
    uploaded_by: user.user_id,
    filename: 'policy.txt',
    status: 'Indexed',
    stage: 'Complete',
    progress: 100,
    access_version: 4,
    index_version: 'active-index',
    storage_key: storageKey,
    allowed_roles: [{ role_id: 'old-role' }],
    ingestion_job: null,
  };

  const result = await ingestDocument({
    user,
    buffer: Buffer.from('same content'),
    filename: 'policy.txt',
    allowedRoleIds: ['new-role'],
    departmentId: 'department-1',
    replaceDocumentId: documentId,
  });

  expect(result).toMatchObject({
    status: 202,
    body: {
      document_id: documentId,
      disposition: 'access_updated',
      permissions_changed: true,
      index_sync_pending: true,
    },
  });
  expect(mockDb.document.updateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ id: documentId, access_version: 4, status: { not: 'Processing' } }),
    data: { access_version: { increment: 1 }, inherits_folder_permissions: false },
  });
  expect(mockDb.documentRoleAccess.deleteMany).toHaveBeenCalledWith({ where: { document_id: documentId } });
  expect(mockDb.documentRoleAccess.createMany).toHaveBeenCalledWith({
    data: [{ document_id: documentId, role_id: 'new-role' }],
  });
  expect(queueDocumentIndexOperation).toHaveBeenCalledWith(mockDb, {
    org_id: user.org_id, workspace_id: user.workspace_id, document_id: documentId,
  }, 'Access');
  expect(audit.log).toHaveBeenCalledWith(
    { user },
    'document.access.update',
    { type: 'document', id: documentId },
    { allowed_role_ids: ['new-role'] }
  );
  expect(documentAccessWhere).toHaveBeenCalled();
});

test('confirmed content replacement reconciles role grants in the queued replacement transaction', async () => {
  const storageKey = `${documentId}.txt`;
  await fs.writeFile(path.join(uploadDir, storageKey), 'old content');
  existingDocument = {
    id: documentId,
    department_id: 'department-1',
    folder_id: null,
    uploaded_by: user.user_id,
    filename: 'policy.txt',
    status: 'Indexed',
    stage: 'Complete',
    progress: 100,
    access_version: 7,
    index_version: 'active-index',
    storage_key: storageKey,
    allowed_roles: [{ role_id: 'old-role' }],
    ingestion_job: null,
  };

  const result = await ingestDocument({
    user,
    buffer: Buffer.from('new content'),
    filename: 'policy.txt',
    allowedRoleIds: ['new-role'],
    departmentId: 'department-1',
    replaceDocumentId: documentId,
  });

  expect(result).toMatchObject({
    status: 202,
    body: {
      document_id: documentId,
      disposition: 'replacement_queued',
      permissions_changed: true,
    },
  });
  expect(mockDb.document.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: documentId, access_version: 7 }),
    data: expect.objectContaining({
      status: 'Processing',
      access_version: { increment: 1 },
      inherits_folder_permissions: false,
    }),
  }));
  expect(mockDb.documentRoleAccess.createMany).toHaveBeenCalledWith({
    data: [{ document_id: documentId, role_id: 'new-role' }],
  });
  expect(mockDb.documentIngestJob.upsert).toHaveBeenCalled();
});
