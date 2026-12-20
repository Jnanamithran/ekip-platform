const { Readable } = require('stream');
const mockPrisma = {
  user: { findUnique: jest.fn() },
  integrationToken: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  auditLog: { create: jest.fn() },
  connectorSource: { findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn((operation) => operation(mockPrisma)),
};
const mockGetToken = jest.fn();
const mockGetFile = jest.fn();
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('googleapis', () => ({
  google: {
    auth: { OAuth2: jest.fn(() => ({ getToken: mockGetToken, setCredentials: jest.fn(), on: jest.fn() })) },
    drive: jest.fn(() => ({ files: { get: mockGetFile } })),
  },
}));
jest.mock('../src/utils/integrationSecurity', () => ({
  verifyOAuthState: jest.fn(() => 'user-1'),
  encryptToken: jest.fn((token) => `encrypted-${token}`),
  decryptToken: jest.fn((token) => token.replace('encrypted-', '')),
}));
jest.mock('../src/controllers/ai.controller', () => ({ ingestDocument: jest.fn() }));
jest.mock('../src/services/documentAuthorization', () => ({
  validateDocumentDepartment: jest.fn().mockResolvedValue({ departmentId: 'department-1' }),
  validateAllowedRoleIds: jest.fn().mockResolvedValue({ roleIds: ['role-1'] }),
}));

const { ingestDocument } = require('../src/controllers/ai.controller');
const { callback, disconnect, downloadDriveFile, importFiles } = require('../src/controllers/integrations.controller');

describe('Google Drive file downloads', () => {
  test('enforces the size limit while streaming file content', async () => {
    const drive = {
      files: {
        get: jest.fn().mockResolvedValue({
          data: Readable.from([Buffer.from('123'), Buffer.from('456')]),
        }),
      },
    };

    await expect(downloadDriveFile(drive, 'drive-file', 5)).rejects.toMatchObject({
      code: 'DRIVE_FILE_TOO_LARGE',
    });
    expect(drive.files.get).toHaveBeenCalledWith(
      { fileId: 'drive-file', alt: 'media' },
      { responseType: 'stream' }
    );
  });

  test('returns a bounded download as a buffer', async () => {
    const drive = {
      files: {
        get: jest.fn().mockResolvedValue({
          data: Readable.from([Buffer.from('safe'), Buffer.from(' file')]),
        }),
      },
    };

    await expect(downloadDriveFile(drive, 'drive-file', 20)).resolves.toEqual(
      Buffer.from('safe file')
    );
  });
});

describe('Google Drive audit events', () => {
  const actor = { user_id: 'user-1', email: 'user@example.test', org_id: 'org-1', workspace_id: 'workspace-1' };
  const tokens = { access_token: 'google-access-secret', refresh_token: 'google-refresh-secret' };
  const headers = { authorization: 'Bearer app-access-secret' };

  beforeEach(() => jest.clearAllMocks());

  function expectAuditEvent(action, resourceType, resourceId) {
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    const [{ data }] = mockPrisma.auditLog.create.mock.calls[0];
    expect(data).toEqual({
      action,
      actor_id: actor.user_id,
      actor_email: actor.email,
      org_id: actor.org_id,
      workspace_id: actor.workspace_id,
      resource_type: resourceType,
      resource_id: resourceId,
    });
  }

  test('connect records the actor resolved from signed state after credentials are saved', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      active: true,
      email: actor.email,
      role: { permissions: ['drive:connect'] },
      department: { workspace: { id: actor.workspace_id, org_id: actor.org_id, organization: {} } },
    });
    mockGetToken.mockResolvedValue({ tokens });
    const res = { redirect: jest.fn() };

    await callback({ query: { code: 'oauth-code', state: 'signed-oauth-state' }, headers }, res);

    expect(res.redirect).toHaveBeenCalledWith(expect.stringContaining('connected=google'));
    expectAuditEvent('drive.connect', 'integration', 'google');
    expect(mockPrisma.integrationToken.upsert.mock.invocationCallOrder[0])
      .toBeLessThan(mockPrisma.auditLog.create.mock.invocationCallOrder[0]);
  });

  test('disconnect logs only when a connection was removed', async () => {
    mockPrisma.integrationToken.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const res = { json: jest.fn() };

    await disconnect({ user: actor, headers }, res);
    await disconnect({ user: actor, headers }, res);

    expect(res.json).toHaveBeenCalledTimes(2);
    expectAuditEvent('drive.disconnect', 'integration', 'google');
  });

  test('import links the new document and skips failed ingestions', async () => {
    mockPrisma.integrationToken.findUnique.mockResolvedValue({
      access_token: `encrypted-${tokens.access_token}`,
      refresh_token: `encrypted-${tokens.refresh_token}`,
    });
    mockGetFile.mockImplementation(async ({ fileId, alt }) => ({
      data: alt === 'media'
        ? Readable.from(['contents'])
        : { id: fileId, name: `${fileId}.pdf`, mimeType: 'application/pdf' },
    }));
    ingestDocument.mockResolvedValueOnce({ status: 202, body: { document_id: 'document-1' } })
      .mockResolvedValueOnce({ status: 500, body: { error: 'Import failed' } });
    const res = { json: jest.fn() };

    await importFiles({
      user: actor,
      headers,
      body: { department_id: 'department-1', files: [{ file_id: 'first' }, { file_id: 'second' }] },
    }, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ imported_count: 1, skipped_count: 1 }));
    expectAuditEvent('drive.import', 'document', 'document-1');
  });
});
