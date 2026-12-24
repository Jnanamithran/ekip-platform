const express = require('express');
const request = require('supertest');

const mockPrisma = {
  aiAnswerHistory: {
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

jest.mock('../src/middleware/auth.middleware', () => ({
  authenticate: (req, _res, next) => {
    req.user = {
      user_id: 'user-1',
      org_id: 'org-1',
      workspace_id: 'workspace-1',
      is_owner: true,
      permissions: ['documents:search'],
    };
    next();
  },
  requirePermission: () => (_req, _res, next) => next(),
  requireAnyPermission: () => (_req, _res, next) => next(),
}));

const mockGetAuthorizedDocumentAccess = jest.fn();
jest.mock('../src/services/documentAuthorization', () => ({
  documentAccessWhere: () => ({}),
  getAuthorizedDocumentAccess: (...args) => mockGetAuthorizedDocumentAccess(...args),
}));

const mockAuditLog = jest.fn();
jest.mock('../src/utils/audit', () => ({
  log: (...args) => mockAuditLog(...args),
}));

const knowledgeRoutes = require('../src/routes/knowledge.routes');

const app = express();
app.use(express.json());
app.use('/api/knowledge', knowledgeRoutes);

beforeEach(() => {
  jest.clearAllMocks();
});

test('PUT /answers/:id/verification verifies a cited answer and returns its review state', async () => {
  const futureDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  mockPrisma.aiAnswerHistory.findFirst.mockResolvedValue({
    id: 'answer-1',
    sources: [{ document_id: 'doc-1', version_number: 2 }],
  });
  mockGetAuthorizedDocumentAccess.mockResolvedValue([
    { id: 'doc-1', version_number: 2 },
  ]);
  mockPrisma.aiAnswerHistory.updateMany.mockResolvedValue({ count: 1 });
  mockAuditLog.mockResolvedValue();

  const res = await request(app)
    .put('/api/knowledge/answers/answer-1/verification')
    .send({ review_by: futureDate });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    status: 'verified',
    verified_at: expect.any(String),
    review_by: `${futureDate}T23:59:59.999Z`,
    can_verify: true,
  });
  expect(mockPrisma.aiAnswerHistory.updateMany).toHaveBeenCalledWith({
    where: { id: 'answer-1', user_id: 'user-1', org_id: 'org-1', workspace_id: 'workspace-1', sql: null, has_answer: true },
    data: { verified_at: expect.any(Date), verified_by: 'user-1', review_by: new Date(`${futureDate}T23:59:59.999Z`) },
  });
  expect(mockAuditLog).toHaveBeenCalledWith(
    expect.any(Object),
    'verify',
    { type: 'answer', id: 'answer-1' },
    { review_by: `${futureDate}T23:59:59.999Z` },
  );
});
