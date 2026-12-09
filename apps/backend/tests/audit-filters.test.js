process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

const request = require('supertest');
const jwt = require('jsonwebtoken');

const mockPrisma = {
  user: { findUnique: jest.fn() },
  auditLog: { findMany: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const app = require('../src/app');

function getAudit(query) {
  const token = jwt.sign({ user_id: 'viewer' }, process.env.JWT_SECRET);
  return request(app).get('/admin/audit').set('Authorization', `Bearer ${token}`).query(query);
}

const target = {
  id: 'selected', org_id: 'org-1', actor_id: 'actor', action: 'document.view',
  resource_type: 'document', resource_id: 'doc-1', created_at: new Date('2026-12-09T18:00:00Z'),
};
const rows = [
  target,
  { ...target, id: 'older', actor_id: 'other', action: 'search', resource_type: 'query',
    resource_id: 'query-1', created_at: new Date('2026-12-08T23:59:59Z') },
  { ...target, id: 'newer', actor_id: 'other', action: 'search', resource_type: 'query',
    resource_id: 'query-1', created_at: new Date('2026-12-10T00:00:00Z') },
  { ...target, id: 'other-org', org_id: 'org-2' },
];

beforeEach(() => {
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'viewer', active: true, department_id: 'dept-1', role_id: 'role-1',
    role: { name: 'Auditor', permissions: ['audit:view'] },
    department: { workspace_id: 'ws-1', workspace: { org_id: 'org-1', organization: {} } },
  });
  mockPrisma.auditLog.findMany.mockClear().mockImplementation(async ({ where }) => {
    const { created_at: dates, ...exact } = where;
    return rows.filter((row) => Object.entries(exact).every(([key, value]) => row[key] === value)
      && (!dates?.gte || row.created_at >= dates.gte)
      && (!dates?.lte || row.created_at <= dates.lte));
  });
});

test.each([
  [{ actor_id: 'actor' }, ['selected']],
  [{ action: 'document.view' }, ['selected']],
  [{ resource_type: 'document' }, ['selected']],
  [{ resource_id: 'doc-1' }, ['selected']],
  [{ from: '2026-12-09' }, ['selected', 'newer']],
  [{ to: '2026-12-09' }, ['selected', 'older']],
  [{ actor_id: 'actor', action: 'search' }, []],
  [{ from: '2026-12-09T18:00:00Z', to: '2026-12-09T18:00:00Z' }, ['selected']],
])('narrows the caller organization’s audit rows for %j', async (query, ids) => {
  const res = await getAudit({ ...query, org_id: 'org-2' });

  expect(res.status).toBe(200);
  expect(res.body.rows.map(({ id }) => id)).toEqual(ids);
});

test.each([
  { actor_id: ['actor', 'other'] },
  { from: 'not-a-date' },
  { to: '2026-02-30' },
  { from: '2026-12-10', to: '2026-12-09' },
])('rejects invalid filters before querying the database for %j', async (query) => {
  const res = await getAudit(query);

  expect(res.status).toBe(400);
  expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
});
