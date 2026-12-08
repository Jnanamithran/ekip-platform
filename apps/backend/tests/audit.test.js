const mockCreate = jest.fn();
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({ auditLog: { create: mockCreate } })),
}));

const audit = require('../src/utils/audit');

beforeEach(() => mockCreate.mockReset());

test('writes an audit row with the actor, resource, and request metadata', async () => {
  const req = {
    user: { user_id: 'user-1', email: 'actor@example.test', org_id: 'org-1', workspace_id: 'ws-1' },
    ip: '192.0.2.1',
    socket: { remoteAddress: '127.0.0.1' },
    id: 'server-request-1',
    headers: { 'user-agent': 'test-agent', 'x-request-id': 'header-request-1' },
  };
  const meta = { status: 'failure', reason: 'access denied' };

  await audit.log(req, 'document.delete', { type: 'document', id: 'doc-1' }, meta);

  expect(mockCreate).toHaveBeenCalledWith({
    data: {
      org_id: 'org-1',
      workspace_id: 'ws-1',
      actor_id: 'user-1',
      actor_email: 'actor@example.test',
      action: 'document.delete',
      resource_type: 'document',
      resource_id: 'doc-1',
      metadata: meta,
      ip: '192.0.2.1',
      user_agent: 'test-agent',
      request_id: 'server-request-1',
      status: 'failure',
    },
  });
});

test('logs a database error and resolves so the request can continue', async () => {
  mockCreate.mockRejectedValueOnce(Object.assign(new Error('connection dropped'), { code: 'P1001' }));
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-request-id': 'request-2' } };
    await expect(audit.log(req, 'auth.login')).resolves.toBeUndefined();

    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'auth.login', ip: '127.0.0.1', request_id: 'request-2' }),
    });
    expect(errorLog).toHaveBeenCalledWith('[audit] Failed to write audit log', {
      action: 'auth.login', name: 'Error', code: 'P1001',
    });
  } finally {
    errorLog.mockRestore();
  }
});
