jest.mock('axios');
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn().mockReturnValue({
    aiConversation: {
      create: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
      findFirst: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    aiRequestProgress: { deleteMany: jest.fn(), create: jest.fn() },
    aiAnswerHistory: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    document: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(),
    auditLog: { create: jest.fn() },
  }),
}));

const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { ask } = require('../src/controllers/ai.controller');

const { value: prisma } = PrismaClient.mock.results[0];
const req = {
  user: { user_id: 'user', org_id: 'org', workspace_id: 'workspace', is_owner: true },
  body: { request_id: 'search-id', query: 'What is our policy?' },
  headers: {},
};

function response() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  return res;
}

beforeEach(() => {
  jest.resetAllMocks();
  prisma.aiConversation.create.mockResolvedValue({ id: 'conversation-1' });
  prisma.aiConversation.findFirst.mockResolvedValue({ id: 'conversation-1' });
  prisma.aiConversation.updateMany.mockResolvedValue({ count: 1 });
  prisma.$transaction.mockImplementation((read) => read(prisma));
  prisma.user.findUnique.mockResolvedValue({
    id: 'user', active: true, role_id: 'owner-role', department_id: 'department',
    role: { scope: 'organization', permissions: [] },
    department: { workspace_id: 'workspace', workspace: { org_id: 'org', organization: { owner_user_id: 'user' } } },
  });
  prisma.aiConversation.create.mockResolvedValue({ id: 'conversation-1' });
  prisma.aiConversation.findFirst.mockResolvedValue({ id: 'conversation-1' });
  prisma.aiConversation.updateMany.mockResolvedValue({ count: 1 });
  prisma.aiAnswerHistory.create.mockResolvedValue({ id: 'history' });
  prisma.aiAnswerHistory.findMany.mockResolvedValue([]);
  prisma.document.findMany.mockResolvedValue([
    { id: 'doc-a', access_version: 1 },
    { id: 'doc-b', access_version: 1 },
  ]);
  axios.post.mockResolvedValue({
    data: {
      sources: ['doc-a', 'doc-a', 'doc-b'].map((document_id) => ({ document_id })),
      answer: 'Answer text',
      has_answer: true,
      context_document_versions: { 'doc-a': 1, 'doc-b': 1 },
    },
  });
});

test('an answered search writes one audit row with distinct cited document IDs', async () => {
  const res = response();
  await ask(req, res);

  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ has_answer: true }));
  expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
  expect(prisma.auditLog.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      action: 'search',
      resource_type: 'search',
      resource_id: 'search-id',
      actor_id: 'user',
      workspace_id: 'workspace',
      metadata: expect.objectContaining({
        question: req.body.query,
        cited_document_ids: ['doc-a', 'doc-b'],
        has_answer: true,
        role_id: null,
        department_id: null,
        workspace_id: 'workspace',
        latency_ms: expect.any(Number),
      }),
    }),
  });
});

test('an unanswered search can still have cited documents', async () => {
  axios.post.mockResolvedValue({
    data: {
      sources: [{ document_id: 'doc-a' }],
      has_answer: false,
      context_document_versions: { 'doc-a': 1 },
    },
  });
  prisma.document.findMany.mockResolvedValue([{ id: 'doc-a', access_version: 1 }]);

  await ask(req, response());

  expect(prisma.auditLog.create.mock.calls[0][0].data.metadata)
    .toEqual(expect.objectContaining({
      question: req.body.query,
      cited_document_ids: ['doc-a'],
      has_answer: false,
      role_id: null,
      department_id: null,
      workspace_id: 'workspace',
      latency_ms: expect.any(Number),
    }));
});

test('a search rejected after access changes is audited without restricted document IDs', async () => {
  prisma.document.findMany.mockResolvedValue([{ id: 'doc-a', access_version: 2 }]);
  const res = response();
  await ask(req, res);

  expect(res.status).toHaveBeenCalledWith(409);
  expect(prisma.auditLog.create.mock.calls[0][0].data.metadata)
    .toEqual({ question: req.body.query, cited_document_ids: [], has_answer: false });
});
