jest.mock('@prisma/client', () => {
  const db = {
    auditLog: { findMany: jest.fn() },
    aiAnswerHistory: { findMany: jest.fn(), deleteMany: jest.fn() },
    user: { findMany: jest.fn() },
  };
  return { PrismaClient: jest.fn(() => db) };
});

const { PrismaClient } = require('@prisma/client');
const { queryAnalytics } = require('../src/controllers/admin.controller');
const { clearAnswerHistory } = require('../src/controllers/ai.controller');

const db = new PrismaClient();

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({ now: new Date('2026-12-08T12:00:00Z') });
});

afterEach(() => jest.useRealTimers());

function response() {
  return { json: jest.fn(), status: jest.fn().mockReturnThis() };
}

test('clearing answer history leaves the seven-day search counts intact', async () => {
  const created_at = new Date('2026-12-08T10:00:00Z');
  let history = [{ created_at }];
  db.auditLog.findMany.mockResolvedValue([{ created_at }]);
  db.aiAnswerHistory.findMany.mockImplementation(async () => history);
  db.aiAnswerHistory.deleteMany.mockImplementation(async () => {
    const count = history.length;
    history = [];
    return { count };
  });
  const req = { user: { org_id: 'org-1', user_id: 'user-1', is_owner: true } };
  const before = response();
  const cleared = response();
  const after = response();

  await queryAnalytics(req, before);
  await clearAnswerHistory(req, cleared);
  await queryAnalytics(req, after);

  expect(cleared.json).toHaveBeenCalledWith({ deleted: 1 });
  const data = [
    { date: '2026-12-02', count: 0 },
    { date: '2026-12-03', count: 0 },
    { date: '2026-12-04', count: 0 },
    { date: '2026-12-05', count: 0 },
    { date: '2026-12-06', count: 0 },
    { date: '2026-12-07', count: 0 },
    { date: '2026-12-08', count: 1 },
  ];
  expect(before.json).toHaveBeenCalledWith({ data });
  expect(after.json).toHaveBeenCalledWith({ data });
  expect(db.aiAnswerHistory.findMany).not.toHaveBeenCalled();
  expect(db.auditLog.findMany).toHaveBeenCalledWith({
    where: {
      org_id: 'org-1',
      action: 'search',
      created_at: {
        gte: new Date('2026-12-02T00:00:00Z'),
        lt: new Date('2026-12-09T00:00:00Z'),
      },
    },
    select: { created_at: true, actor_id: true, metadata: true },
  });
});

test('department-scoped admins only count searches from actors in managed departments', async () => {
  db.user.findMany.mockResolvedValue([{ id: 'user-1' }]);
  db.auditLog.findMany.mockResolvedValue([]);
  const req = { user: { org_id: 'org-1', role_scope: 'department', role_department_id: 'dept-1' } };

  await queryAnalytics(req, response());

  expect(db.user.findMany).toHaveBeenCalledWith({
    where: { department: { id: { in: ['dept-1'] }, workspace: { org_id: 'org-1' } } },
    select: { id: true },
  });
  expect(db.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ org_id: 'org-1', actor_id: { in: ['user-1'] } }),
  }));
});
