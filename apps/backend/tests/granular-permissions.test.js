process.env.JWT_SECRET = 'granular-permissions-test-secret-at-least-32-chars';

const request = require('supertest');
const { signAccessToken } = require('../src/utils/jwt');
const { PERMISSIONS, OWNER_PERMISSIONS } = require('../src/utils/permissions');

const mockPrisma = {
  user: { findUnique: jest.fn(), findMany: jest.fn() },
  aiAnswerHistory: { findMany: jest.fn() },
  aiEvaluationFeedback: { findMany: jest.fn() },
  savedPrompt: { create: jest.fn() },
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const app = require('../src/app');
const authorization = `Bearer ${signAccessToken({ user_id: 'user-1' })}`;

function makeUser(permissions, scope = 'organization') {
  return {
    id: 'user-1',
    email: 'user@example.test',
    active: true,
    role_id: 'role-1',
    department_id: 'dept-1',
    role: {
      id: 'role-1',
      name: 'Custom Role',
      permissions,
      is_owner: false,
      scope,
      department_id: scope === 'department' ? 'dept-1' : null,
      scope_review_required: false,
      position: 2,
      org_id: 'org-1',
    },
    department: {
      name: 'Engineering',
      workspace_id: 'ws-1',
      workspace: {
        org_id: 'org-1',
        organization: { owner_user_id: 'owner-1' },
      },
    },
    authorized_departments: [],
  };
}

beforeEach(() => {
  jest.resetAllMocks();
});

test('exposes the granular permissions on PERMISSIONS while keeping audit:view owner-only', () => {
  expect(PERMISSIONS).toEqual(
    expect.arrayContaining([
      'data_sources:manage',
      'prompts:manage_team',
      'evaluations:manage',
      'knowledge_gaps:view',
    ])
  );
  expect(PERMISSIONS).not.toContain('audit:view');
  expect(OWNER_PERMISSIONS).toContain('audit:view');
});

test('allows knowledge_gaps:view for both organization and department-scoped roles', async () => {
  mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([]);
  mockPrisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['knowledge_gaps:view'], 'organization'));
  await request(app).get('/admin/knowledge-gaps').set('Authorization', authorization).expect(200);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['knowledge_gaps:view'], 'department'));
  await request(app).get('/admin/knowledge-gaps').set('Authorization', authorization).expect(200);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['analytics:view'], 'organization'));
  await request(app).get('/admin/knowledge-gaps').set('Authorization', authorization).expect(403);
});

test('allows evaluations:manage only for organization-scoped roles', async () => {
  mockPrisma.aiEvaluationFeedback.findMany.mockResolvedValue([]);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['evaluations:manage'], 'organization'));
  await request(app).get('/admin/evaluation-candidates').set('Authorization', authorization).expect(200);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['evaluations:manage'], 'department'));
  await request(app).get('/admin/evaluation-candidates').set('Authorization', authorization).expect(403);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['analytics:view'], 'organization'));
  await request(app).get('/admin/evaluation-candidates').set('Authorization', authorization).expect(403);
});

test('allows prompts:manage_team to create team prompts without workspace:manage', async () => {
  mockPrisma.savedPrompt.create.mockResolvedValue({
    id: 'prompt-1',
    name: 'Policy check',
    content: 'Summarize policy changes',
    is_team: true,
    updated_at: new Date(),
  });

  mockPrisma.user.findUnique.mockResolvedValue(
    makeUser(['documents:search', 'prompts:manage_team'], 'department')
  );
  await request(app)
    .post('/ai/prompts')
    .set('Authorization', authorization)
    .send({ name: 'Policy check', content: 'Summarize policy changes', is_team: true })
    .expect(201);

  mockPrisma.user.findUnique.mockResolvedValue(makeUser(['documents:search'], 'organization'));
  await request(app)
    .post('/ai/prompts')
    .set('Authorization', authorization)
    .send({ name: 'Policy check', content: 'Summarize policy changes', is_team: true })
    .expect(403);
});
