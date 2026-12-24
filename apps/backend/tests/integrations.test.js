const { Readable } = require('stream');
const mockGenerateAuthUrl = jest.fn(({ state }) => `https://accounts.google.test/auth?state=${state}`);
const mockPrisma = {
  user: { findUnique: jest.fn() },
  integrationToken: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
  ssoExchange: { create: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn() },
  auditLog: { create: jest.fn() },
  connectorSource: { findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn((operation) => operation(mockPrisma)),
};
const mockGetToken = jest.fn();
const mockGetFile = jest.fn();
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('googleapis', () => ({
  google: {
    auth: { OAuth2: jest.fn(() => ({
      generateAuthUrl: mockGenerateAuthUrl, getToken: mockGetToken, setCredentials: jest.fn(), on: jest.fn(),
    })) },
    drive: jest.fn(() => ({ files: { get: mockGetFile } })),
  },
}));
jest.mock('../src/utils/integrationSecurity', () => ({
  encryptToken: jest.fn((token) => `encrypted-${token}`),
  decryptToken: jest.fn((token) => token.replace('encrypted-', '')),
}));
jest.mock('../src/controllers/ai.controller', () => ({ ingestDocument: jest.fn() }));
jest.mock('../src/services/documentAuthorization', () => ({
  validateDocumentDepartment: jest.fn().mockResolvedValue({ departmentId: 'department-1' }),
  validateAllowedRoleIds: jest.fn().mockResolvedValue({ roleIds: ['role-1'] }),
}));

const { ingestDocument } = require('../src/controllers/ai.controller');
const {
  callback, completeDriveConnection, connect, disconnect, downloadDriveFile, importFiles,
} = require('../src/controllers/integrations.controller');
const { hashToken } = require('../src/utils/refreshToken');

function mockResponse() {
  const res = {
    status: jest.fn(),
    set: jest.fn(),
    json: jest.fn(),
    redirect: jest.fn(),
  };
  res.status.mockReturnValue(res);
  res.set.mockReturnValue(res);
  res.json.mockReturnValue(res);
  res.redirect.mockReturnValue(res);
  return res;
}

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

describe('Google Drive OAuth state binding', () => {
  const actor = { user_id: 'user-1', email: 'user@example.test', org_id: 'org-1', workspace_id: 'workspace-1' };
  const tokens = { access_token: 'google-access-secret', refresh_token: 'google-refresh-secret' };
  const headers = { authorization: 'Bearer app-access-secret' };
  const proof = Buffer.alloc(32, 9).toString('base64url');
  const sessionVersion = 4;

  beforeEach(() => jest.clearAllMocks());

  async function startFlow() {
    mockPrisma.ssoExchange.deleteMany.mockResolvedValue({ count: 0 });
    mockPrisma.ssoExchange.create.mockResolvedValue({});
    const res = mockResponse();
    await connect({ query: { challenge: hashToken(proof) }, user: actor, sessionVersion }, res, jest.fn());
    const state = res.json.mock.calls[0][0].state;
    const flow = mockPrisma.ssoExchange.create.mock.calls[0][0].data;
    return { res, state, flow };
  }

  function completionRequest(state, browserProof = proof, user = actor, version = sessionVersion) {
    return {
      body: { code: 'oauth-code', state, proof: browserProof },
      user,
      sessionVersion: version,
      headers,
    };
  }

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

  test('stores expiring one-time state bound to the browser proof and authenticated identity', async () => {
    const { res, state, flow } = await startFlow();

    expect(flow).toMatchObject({
      connection: 'drive-google',
      purpose: 'oauth-connect:user-1',
      digest: hashToken(state),
      payload: {
        challenge: hashToken(proof),
        user_id: actor.user_id,
        org_id: actor.org_id,
        workspace_id: actor.workspace_id,
        session_version: sessionVersion,
      },
    });
    expect(flow.payload.challenge).not.toBe(proof);
    expect(flow.expires_at.getTime()).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
    expect(flow.expires_at.getTime()).toBeLessThan(Date.now() + 11 * 60 * 1000);
    expect(mockPrisma.ssoExchange.deleteMany).toHaveBeenNthCalledWith(1, {
      where: {
        connection: 'drive-google',
        purpose: { startsWith: 'oauth-connect:' },
        expires_at: { lte: expect.any(Date) },
      },
    });
    expect(mockPrisma.ssoExchange.deleteMany).toHaveBeenNthCalledWith(2, {
      where: { connection: 'drive-google', purpose: 'oauth-connect:user-1' },
    });
    expect(mockGenerateAuthUrl.mock.calls[0][0].state).toBe(state);
    expect(res.json).toHaveBeenCalledWith({
      url: expect.stringContaining(encodeURIComponent(state)),
      state,
    });
  });

  test('relays the provider code in the URL fragment without exchanging it', () => {
    const state = Buffer.alloc(32, 8).toString('base64url');
    const res = mockResponse();
    callback({ query: { code: 'oauth-code', state }, headers }, res);

    const redirected = new URL(res.redirect.mock.calls[0][0]);
    expect(redirected.search).toBe('');
    expect(new URLSearchParams(redirected.hash.slice(1))).toEqual(new URLSearchParams({
      drive_code: 'oauth-code',
      drive_state: state,
    }));
    expect(res.set).toHaveBeenCalledWith({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  test('exchanges and saves credentials only after authenticated state validation', async () => {
    const { state, flow } = await startFlow();
    mockGetToken.mockResolvedValue({ tokens });
    mockPrisma.ssoExchange.findFirst.mockResolvedValue({ payload: flow.payload });
    mockPrisma.ssoExchange.deleteMany.mockClear().mockResolvedValue({ count: 1 });
    const res = mockResponse();

    await completeDriveConnection(completionRequest(state), res);

    expect(mockPrisma.ssoExchange.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        connection: 'drive-google',
        purpose: 'oauth-connect:user-1',
        digest: hashToken(state),
        expires_at: { gt: expect.any(Date) },
      }),
    });
    expect(mockPrisma.ssoExchange.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockGetToken).toHaveBeenCalledWith('oauth-code');
    expect(mockPrisma.integrationToken.upsert).toHaveBeenCalledWith({
      where: { user_id_provider: { user_id: actor.user_id, provider: 'google' } },
      update: expect.objectContaining({
        access_token: 'encrypted-google-access-secret',
        refresh_token: 'encrypted-google-refresh-secret',
      }),
      create: expect.objectContaining({
        user_id: actor.user_id,
        provider: 'google',
        access_token: 'encrypted-google-access-secret',
        refresh_token: 'encrypted-google-refresh-secret',
      }),
    });
    expect(res.json).toHaveBeenCalledWith({ connected: true });
    expectAuditEvent('drive.connect', 'integration', 'google');
    expect(mockPrisma.integrationToken.upsert.mock.invocationCallOrder[0])
      .toBeLessThan(mockPrisma.auditLog.create.mock.invocationCallOrder[0]);
  });

  test.each([
    ['EKIP user', { user_id: 'another-user' }, sessionVersion],
    ['organization', { org_id: 'another-org' }, sessionVersion],
    ['workspace', { workspace_id: 'another-workspace' }, sessionVersion],
    ['authenticated session version', actor, sessionVersion + 1],
  ])('rejects state bound to a different %s', async (_binding, user, version) => {
    const { state, flow } = await startFlow();
    mockPrisma.ssoExchange.findFirst.mockResolvedValue({ payload: flow.payload });
    mockPrisma.ssoExchange.deleteMany.mockClear();
    const res = mockResponse();

    await completeDriveConnection(completionRequest(state, proof, { ...actor, ...user }, version), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockPrisma.ssoExchange.deleteMany).not.toHaveBeenCalled();
    expect(mockGetToken).not.toHaveBeenCalled();
    expect(mockPrisma.integrationToken.upsert).not.toHaveBeenCalled();
  });

  test('rejects a wrong browser proof and an expired state before exchanging the code', async () => {
    const { state, flow } = await startFlow();
    mockPrisma.ssoExchange.findFirst.mockResolvedValue({ payload: flow.payload });
    const wrongProof = Buffer.alloc(32, 10).toString('base64url');
    const wrongProofResponse = mockResponse();
    await completeDriveConnection(completionRequest(state, wrongProof), wrongProofResponse);
    expect(wrongProofResponse.status).toHaveBeenCalledWith(400);

    mockPrisma.ssoExchange.findFirst.mockResolvedValue(null);
    const expiredResponse = mockResponse();
    await completeDriveConnection(completionRequest(state), expiredResponse);
    expect(expiredResponse.status).toHaveBeenCalledWith(400);
    expect(mockPrisma.ssoExchange.findFirst).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ expires_at: { gt: expect.any(Date) } }),
    });
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  test('consumes OAuth state atomically so concurrent replays exchange the code once', async () => {
    const { state, flow } = await startFlow();
    mockPrisma.ssoExchange.findFirst.mockResolvedValue({ payload: flow.payload });
    mockPrisma.ssoExchange.deleteMany.mockClear()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    mockGetToken.mockResolvedValue({ tokens });
    const first = mockResponse();
    const second = mockResponse();

    await Promise.all([
      completeDriveConnection(completionRequest(state), first),
      completeDriveConnection(completionRequest(state), second),
    ]);

    expect([first, second].filter((res) => res.json.mock.calls[0]?.[0]?.connected)).toHaveLength(1);
    expect([first, second].filter((res) => res.status.mock.calls[0]?.[0] === 400)).toHaveLength(1);
    expect(mockGetToken).toHaveBeenCalledTimes(1);
    expect(mockPrisma.integrationToken.upsert).toHaveBeenCalledTimes(1);
  });

  test('preserves the stored refresh token when Google omits one on reconnect', async () => {
    const { state, flow } = await startFlow();
    mockPrisma.ssoExchange.findFirst.mockResolvedValue({ payload: flow.payload });
    mockPrisma.ssoExchange.deleteMany.mockClear().mockResolvedValue({ count: 1 });
    mockGetToken.mockResolvedValue({ tokens: { access_token: 'new-access-secret' } });

    await completeDriveConnection(completionRequest(state), mockResponse());

    const { update, create } = mockPrisma.integrationToken.upsert.mock.calls[0][0];
    expect(update).not.toHaveProperty('refresh_token');
    expect(create).not.toHaveProperty('refresh_token');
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
