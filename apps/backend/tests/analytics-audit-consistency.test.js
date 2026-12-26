const mockPrisma = {
  auditLog: { findMany: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) },
  aiAnswerHistory: { deleteMany: jest.fn(), groupBy: jest.fn() },
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const prisma = mockPrisma;
const { queryAnalytics, usageAnalytics } = require('../src/controllers/admin.controller');

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(c) { this.statusCode = c; return this; },
    set(k, v) { this.headers[k] = v; return this; },
    json(b) { this.body = b; return this; },
  };
  return res;
}

describe('Analytics AuditLog consistency', () => {
  beforeEach(() => jest.clearAllMocks());

  test('total from queryAnalytics equals sum of usageAnalytics rows, including Unknown role and excluding other workspaces', async () => {
    const now = new Date();
    prisma.auditLog.findMany.mockResolvedValue([
      { created_at: now, actor_id: 'u1', metadata: { workspace_id: 'ws1', department_id: 'd1', role_id: 'r1', has_answer: true, latency_ms: 100, question: 'Q1' } },
      { created_at: now, actor_id: 'u2', metadata: { workspace_id: 'ws1', department_id: 'd1', role_id: null, has_answer: false, latency_ms: 200, question: 'Q1' } },
      { created_at: now, actor_id: 'u3', metadata: { workspace_id: 'ws2', department_id: 'd2', role_id: 'r1', has_answer: true, latency_ms: 50, question: 'Other WS' } },
    ]);
    prisma.organizationRole.findMany.mockResolvedValue([{ id: 'r1', name: 'Owner' }]);

    const req = { user: { org_id: 'org1', workspace_id: 'ws1', is_owner: true, permissions: ['analytics:view'] } };
    const qRes = makeRes();
    const uRes = makeRes();
    await queryAnalytics(req, qRes);
    await usageAnalytics(req, uRes);

    const total = qRes.body.data.reduce((s, d) => s + d.count, 0);
    const tableSum = uRes.body.usage.reduce((s, r) => s + r.count, 0);
    expect(total).toBe(2);
    expect(tableSum).toBe(total);
    expect(uRes.body.usage.find((r) => r.role === 'Unknown role').count).toBe(1);
    expect(prisma.aiAnswerHistory.groupBy).not.toHaveBeenCalled();
  });

  test('department admin is restricted to their department in both endpoints, including legacy entries without department_id', async () => {
    const now = new Date();
    prisma.user.findMany.mockResolvedValue([{ id: 'u1' }]);
    prisma.auditLog.findMany.mockResolvedValue([
      { created_at: now, actor_id: 'u1', metadata: { workspace_id: 'ws1', department_id: 'd1', role_id: 'r1', has_answer: true, latency_ms: 100 } },
      { created_at: now, actor_id: 'u1', metadata: { workspace_id: 'ws1', role_id: 'r1', has_answer: true, latency_ms: 120 } },
      { created_at: now, actor_id: 'u2', metadata: { workspace_id: 'ws1', role_id: 'r1', has_answer: true, latency_ms: 90 } },
      { created_at: now, actor_id: 'u2', metadata: { workspace_id: 'ws1', department_id: 'd2', role_id: 'r1', has_answer: true, latency_ms: 80 } },
    ]);
    prisma.organizationRole.findMany.mockResolvedValue([{ id: 'r1', name: 'Staff' }]);

    const req = {
      user: {
        org_id: 'org1',
        workspace_id: 'ws1',
        is_owner: false,
        role_scope: 'department',
        authorized_department_ids: ['d1'],
        permissions: ['analytics:view'],
      },
    };
    const qRes = makeRes();
    const uRes = makeRes();
    await queryAnalytics(req, qRes);
    await usageAnalytics(req, uRes);

    const total = qRes.body.data.reduce((s, d) => s + d.count, 0);
    const tableSum = uRes.body.usage.reduce((s, r) => s + r.count, 0);
    expect(total).toBe(2);
    expect(tableSum).toBe(2);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { department: { id: { in: ['d1'] }, workspace: { org_id: 'org1' } } },
      select: { id: true },
    });
  });
});
