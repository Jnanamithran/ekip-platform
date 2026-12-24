const mockUser = {
  user_id: 'owner-1',
  org_id: 'org-1',
  workspace_id: 'workspace-1',
  department_id: 'department-1',
  role_id: 'role-1',
  role_scope: 'organization',
  role_scope_review_required: false,
  permissions: ['documents:upload', 'documents:delete'],
  is_owner: false,
};

const mockSource = {
  id: 'source-1',
  kind: 'folder',
  owner_id: 'owner-1',
  org_id: 'org-1',
  workspace_id: 'workspace-1',
  department_id: 'department-1',
  role_ids: ['role-1'],
  interval_secs: 300,
  next_sync_at: new Date(0),
};

const mockDb = {
  user: { findUnique: jest.fn() },
  connectorSource: { findFirst: jest.fn(), updateMany: jest.fn() },
  connectorFile: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  document: { findMany: jest.fn(), updateMany: jest.fn() },
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));
jest.mock('../src/services/userPrincipal', () => ({
  principalSelect: {},
  principalFromUser: jest.fn(() => mockUser),
}));
jest.mock('../src/services/connectorAdapters', () => ({
  adapters: { folder: jest.fn() },
  offline: jest.fn(() => true),
}));
jest.mock('../src/services/remoteConnectorConfig', () => ({ remoteKind: jest.fn(() => false) }));
jest.mock('../src/controllers/ai.controller', () => ({
  ingestDocument: jest.fn(),
  removeConnectorDocument: jest.fn(),
}));
jest.mock('../src/services/documentIndexOperations', () => ({ queueDocumentIndexOperation: jest.fn() }));
jest.mock('../src/services/documentAuthorization', () => ({
  validateAllowedRoleIds: jest.fn(),
  validateDocumentDepartment: jest.fn(),
}));
jest.mock('../src/utils/logging', () => ({ logInternalError: jest.fn() }));

const { adapters } = require('../src/services/connectorAdapters');
const { ingestDocument, removeConnectorDocument } = require('../src/controllers/ai.controller');
const { validateAllowedRoleIds, validateDocumentDepartment } = require('../src/services/documentAuthorization');
const { nextConnectorSync, syncSource } = require('../src/services/connectorSync');

const failedRead = { id: 'read-failure', version: 'v2', path: 'policies/read-failure.txt' };
const failedQueue = { id: 'queue-failure', version: 'v2', path: 'policies/queue-failure.txt' };
const goodFile = { id: 'good-file', version: 'v1', path: 'policies/good.txt' };

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.user.findUnique.mockResolvedValue({ id: 'owner-1', active: true });
  mockDb.connectorSource.findFirst.mockResolvedValue(mockSource);
  mockDb.connectorSource.updateMany.mockResolvedValue({ count: 1 });
  mockDb.connectorFile.findMany.mockResolvedValue([
    {
      external_id: failedRead.id, document_id: 'doc-read', relative_path: failedRead.path, source_version: 'v1',
    },
    {
      external_id: failedQueue.id, document_id: 'doc-queue', relative_path: failedQueue.path, source_version: 'v1',
    },
    {
      external_id: 'removed-file', document_id: 'doc-removed', relative_path: 'old.txt', source_version: 'v1',
    },
  ]);
  mockDb.document.findMany.mockResolvedValue([
    { id: 'doc-read', status: 'Indexed', stage: 'Complete' },
    { id: 'doc-queue', status: 'Indexed', stage: 'Complete' },
    { id: 'doc-removed', status: 'Indexed', stage: 'Complete' },
  ]);
  mockDb.connectorFile.upsert.mockResolvedValue({});
  mockDb.connectorFile.deleteMany.mockResolvedValue({ count: 1 });
  mockDb.document.updateMany.mockResolvedValue({ count: 1 });
  validateDocumentDepartment.mockResolvedValue({ departmentId: 'department-1' });
  validateAllowedRoleIds.mockResolvedValue({ roleIds: ['role-1'] });
  removeConnectorDocument.mockResolvedValue(true);

  const adapter = {
    discover: jest.fn().mockResolvedValue([failedRead, failedQueue, goodFile]),
    read: jest.fn(async (file) => {
      if (file.id === failedRead.id) throw new Error('Unreadable file');
      return Buffer.from(file.id);
    }),
  };
  adapters.folder.mockResolvedValue(adapter);
  ingestDocument.mockImplementation(async ({ buffer }) => buffer.toString() === failedQueue.id
    ? { status: 503 }
    : { status: 202, body: { document_id: 'new-good-document' } });
});

test('continues after individual read and queue failures and still reconciles removed files', async () => {
  await nextConnectorSync();

  const finalUpdate = mockDb.connectorSource.updateMany.mock.calls.slice(-1)[0][0];
  expect(finalUpdate.data.last_error).toContain(failedRead.path);
  expect(finalUpdate.data.last_error).toContain(failedQueue.path);
  expect(finalUpdate.data.last_error).toContain('2 file');
  expect(finalUpdate.data).not.toHaveProperty('last_success');
  expect(ingestDocument).toHaveBeenCalledTimes(2);
  expect(mockDb.connectorFile.upsert).toHaveBeenCalledTimes(1);
  expect(removeConnectorDocument).toHaveBeenCalledWith(
    mockUser, 'source-1', 'doc-removed'
  );
  expect(mockDb.connectorFile.deleteMany).toHaveBeenCalledWith({
    where: { source_id: 'source-1', external_id: 'removed-file', document_id: 'doc-removed' },
  });
});

test('skips connector files previously deleted manually without reading or importing them', async () => {
  const file = { id: 'external-1', version: 'new-version', path: 'policy.txt' };
  const adapter = { discover: jest.fn().mockResolvedValue([file]), read: jest.fn() };
  adapters.folder.mockResolvedValue(adapter);
  mockDb.connectorFile.findMany.mockResolvedValue([{
    external_id: file.id, document_id: 'doc-suppressed', relative_path: file.path,
    source_version: 'old-version', suppressed: true,
  }]);

  await syncSource({
    id: 'source-1',
    kind: 'folder',
    owner_id: 'owner-1',
    org_id: 'org-1',
    workspace_id: 'workspace-1',
    department_id: 'department-1',
    role_ids: ['role-1'],
    lease_id: 'lease-1',
  }, async () => {});

  expect(adapter.read).not.toHaveBeenCalled();
  expect(ingestDocument).not.toHaveBeenCalled();
  expect(mockDb.connectorFile.upsert).not.toHaveBeenCalled();
});
