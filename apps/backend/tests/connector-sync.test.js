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

const mockDb = {
  user: { findUnique: jest.fn() },
  connectorSource: { updateMany: jest.fn() },
  connectorFile: { findMany: jest.fn(), upsert: jest.fn() },
  document: { findMany: jest.fn() },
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
const { ingestDocument } = require('../src/controllers/ai.controller');
const { validateAllowedRoleIds, validateDocumentDepartment } = require('../src/services/documentAuthorization');
const { syncSource } = require('../src/services/connectorSync');

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.user.findUnique.mockResolvedValue({ id: 'owner-1', active: true });
  mockDb.connectorSource.updateMany.mockResolvedValue({ count: 1 });
  mockDb.connectorFile.findMany.mockResolvedValue([{
    source_id: 'source-1',
    external_id: 'external-1',
    document_id: 'document-1',
    relative_path: 'policy.txt',
    source_version: 'old-version',
    suppressed: true,
  }]);
  mockDb.document.findMany.mockResolvedValue([{ id: 'document-1', status: 'Indexed', stage: 'Complete' }]);
  validateDocumentDepartment.mockResolvedValue({ departmentId: 'department-1' });
  validateAllowedRoleIds.mockResolvedValue({ roleIds: ['role-1'] });
});

test('skips connector files previously deleted manually without reading or importing them', async () => {
  const file = { id: 'external-1', version: 'new-version', path: 'policy.txt' };
  const adapter = { discover: jest.fn().mockResolvedValue([file]), read: jest.fn() };
  adapters.folder.mockResolvedValue(adapter);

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
