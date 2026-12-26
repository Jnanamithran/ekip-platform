process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.TOKEN_ENCRYPTION_KEY = 'cd'.repeat(32);

const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Readable } = require('node:stream');
const { encryptToken } = require('../src/utils/integrationSecurity');

const mockPrisma = {
  aiConversation: {
    create: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
    findFirst: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  aiAnswerHistory: { create: jest.fn(), createMany: jest.fn(), findMany: jest.fn() },
  aiRequestProgress: { deleteMany: jest.fn(), create: jest.fn() },
  dataSource: { findFirst: jest.fn(), findMany: jest.fn() },
  document: { findMany: jest.fn(), findFirst: jest.fn() },
  user: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  organization: { findFirst: jest.fn() },
  auditLog: { create: jest.fn(), findMany: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  teamAssistant: { findFirst: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  savedPrompt: { create: jest.fn() },
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    deleteMany: jest.fn(),
  },
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const app = require('../src/app');
const { authenticate } = require('../src/middleware/auth.middleware');
const { isConversationRecap } = require('../src/services/conversationRecap');
const { workspaceChatIntent } = require('../src/services/workspaceConversation');

const payload = {
  user_id: 'user-1',
  org_id: 'org-1',
  workspace_id: 'ws-1',
  department_id: 'dept-1',
  role: 'Manager',
};
// Mock user shape returned by the new authenticated middleware. Role and
// permissions come from the organization role record (read from the DB), and
// org_id is derived through the department -> workspace -> organization chain.
const ROLE_MANAGER = {
  id: 'role-manager',
  name: 'Manager',
  permissions: ['documents:search', 'documents:upload', 'documents:delete'],
  is_owner: false,
};
const ROLE_INTERN = {
  id: 'role-intern',
  name: 'Intern',
  permissions: ['documents:search'],
  is_owner: false,
};

function makeUser({ role = ROLE_MANAGER, isOwner = false, id = 'user-1' } = {}) {
  return {
    id,
    email: 'a@test.com',
    active: true,
    role_id: role.id,
    department_id: 'dept-1',
    role,
    department: {
      name: 'Engineering',
      workspace_id: 'ws-1',
      workspace: {
        org_id: 'org-1',
        organization: { owner_user_id: isOwner ? id : 'user-99' },
      },
    },
  };
}
const sign = (data, options) => jwt.sign(data, process.env.JWT_SECRET, options);

beforeEach(() => {
  mockPrisma.aiConversation.create.mockReset().mockResolvedValue({ id: 'conversation-1' });
  mockPrisma.aiConversation.findFirst.mockReset().mockResolvedValue({ id: 'conversation-1' });
  mockPrisma.aiConversation.updateMany.mockReset().mockResolvedValue({ count: 1 });
  mockPrisma.aiRequestProgress.deleteMany.mockReset().mockResolvedValue({ count: 0 });
  mockPrisma.aiRequestProgress.create.mockReset().mockResolvedValue({});
  mockPrisma.aiAnswerHistory.create.mockReset();
  mockPrisma.aiAnswerHistory.createMany.mockReset();
  mockPrisma.aiAnswerHistory.findMany.mockReset();
  mockPrisma.dataSource.findMany.mockReset();
  mockPrisma.document.findMany.mockReset();
  mockPrisma.auditLog.create.mockReset();
  mockPrisma.auditLog.findMany.mockReset();
  mockPrisma.refreshToken.create.mockClear();
  mockPrisma.user.findUnique.mockReset();
  mockPrisma.user.update.mockReset();
  mockPrisma.savedPrompt.create.mockReset();
  mockPrisma.organizationRole.findMany.mockReset();
});

test.each([['department', 403], ['organization', 201]])(
  'team prompt creation checks effective workspace management for a %s role', async (scope, status) => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: {
      ...ROLE_MANAGER, scope, department_id: 'dept-1', permissions: ['documents:search', 'workspace:manage'],
    } }));
    mockPrisma.savedPrompt.create.mockResolvedValue({ id: 'prompt-1', is_team: true });
    await request(app).post('/ai/prompts').set('Authorization', 'Bearer ' + sign(payload))
      .send({ name: 'Example', content: 'Summarize documents.', is_team: true }).expect(status);
    expect(mockPrisma.savedPrompt.create).toHaveBeenCalledTimes(status === 201 ? 1 : 0);
  },
);

test('Knowledge Health masks personal data in conflict excerpts for the current viewer', async () => {
  mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: {
    ...ROLE_MANAGER, permissions: ['documents:search', 'knowledge_gaps:view'],
  } }));
  const sources = ['doc-1', 'doc-2'].map((id) => ({ document_id: id, version_number: 1, excerpt: 'Call 415-555-0132' }));
  mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{ id: 'conflict-1', sources, created_at: new Date() }]);
  mockPrisma.document.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(sources.map(({ document_id: id }) => ({
    id, filename: `${id}.pdf`, file_type: 'pdf', version_number: 1, uploader: { email: 'owner@example.test' },
  })));

  const res = await request(app).get('/knowledge/health').set('Authorization', `Bearer ${sign(payload)}`).expect(200);
  expect(res.body.conflicts[0].sources[0]).toMatchObject({ excerpt: 'Call [redacted phone]', owner: '[redacted email]' });
  expect(res.text).not.toContain('415-555-0132');
});

test.each([
  ['/admin/query-history', false],
  ['/admin/query-history/export?format=json', false],
  ['/admin/query-history/export', false],
  ['/admin/query-history', true],
])('applies the viewer masking permission to %s (%s)', async (path, canView) => {
  const pii = 'person@example.test';
  mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: {
    ...ROLE_MANAGER, permissions: ['analytics:view', ...(canView ? ['documents:view_pii'] : [])],
  } }));
  mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{
    id: 'entry', user_id: 'subject', question: 'Contact?', answer: 'Contact ' + pii,
    sources: [], context_document_versions: {}, created_at: new Date(), sql: null,
  }]);
  mockPrisma.user.findMany.mockResolvedValue([{ id: 'subject', email: pii }]);
  mockPrisma.auditLog.create.mockResolvedValue({});
  const response = await request(app).get(path).set('Authorization', 'Bearer ' + sign(payload)).expect(200);
  expect(response.text.includes(pii)).toBe(canView);
  expect(response.text.includes('[redacted email]')).toBe(!canView);
  if (!canView && path === '/admin/query-history') {
    const searched = await request(app).get(path).query({ q: pii })
      .set('Authorization', 'Bearer ' + sign(payload)).expect(200);
    expect(searched.body.entries).toEqual([]);
  }
});

test('department-scoped workspace management does not grant team prompt management', async () => {
  mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: {
    ...ROLE_MANAGER, scope: 'department', department_id: 'dept-1', permissions: ['documents:search', 'workspace:manage'],
  } }));
  await request(app).post('/ai/prompts').set('Authorization', `Bearer ${sign(payload)}`)
    .send({ name: 'Example', content: 'Summarize the selected documents.', is_team: true }).expect(403);
});

test('table extraction counts toward the bulk quota without a query string', async () => {
  mockPrisma.user.findUnique.mockResolvedValue({ ...makeUser(), id: 'extraction-user' });
  const extract = () => request(app).post('/ai/extract-table')
    .set('Authorization', `Bearer ${sign({ user_id: 'extraction-user' })}`).send({});
  const limit = Number(process.env.RATE_LIMIT_EXTRACTION_MAX) || 4;
  for (let attempt = 0; attempt < limit; attempt += 1) await extract().expect(400);
  const res = await extract().expect(429);
  expect(res.body.code).toBe('EXTRACTION_LIMIT');
});

test('branching keeps earlier web and small-talk turns', async () => {
  mockPrisma.user.findUnique.mockResolvedValue(makeUser());
  const base = { sql: null, sources: [], has_answer: true, model: 'system', created_at: new Date() };
  mockPrisma.aiConversation.findFirst.mockResolvedValue({
    id: 'conversation-1', title: 'Example', answers: [
      { ...base, id: 'selected' },
      { ...base, id: 'web', answer: 'Web reply', web_sources: [{ url: 'https://example.test' }] },
      { ...base, id: 'chat', answer: 'Hi! How can I help?' },
    ],
  });
  mockPrisma.$transaction.mockImplementationOnce((callback) => callback(mockPrisma));
  await request(app).post('/ai/conversations/conversation-1/branches')
    .set('Authorization', `Bearer ${sign(payload)}`).send({ turn_id: 'selected' }).expect(201);
  expect(mockPrisma.aiAnswerHistory.createMany).toHaveBeenCalledWith({ data: [
    expect.objectContaining({ answer: 'Hi! How can I help?' }),
    expect.objectContaining({ answer: 'Web reply', web_sources: [{ url: 'https://example.test' }] }),
  ] });
});

describe('Chat recaps', () => {
  const query = 'give me wht we have discussed in this chat';
  const screenshotQuery = 'Get me a bried description of wht we have discussed in this chat all along';
  const recapUser = makeUser({ role: ROLE_INTERN, id: 'recap-user' });
  const ask = (text, conversationId = 'conversation-1') => request(app).post('/ai/ask')
    .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: recapUser.id }))
    .send({ query: text, request_id: 'recap-test', conversation_id: conversationId, webSearchEnabled: true, interactive: true });

  test.each([
    [query, true],
    [screenshotQuery, true],
    ['Could you summarize this conversation so far?', true],
    ['Give me a quick summary of what we’ve covered so far in this conversation.', true],
    ['Catch me up on our discussion.', true],
    ['What are the main points from this thread?', true],
    ['What have we covered?', true],
    ['Summarize the leave policy we discussed in this chat', false],
    ['Give me a brief description of the leave policy we discussed in this chat', false],
  ])('routes %s appropriately', (question, expected) => {
    expect(isConversationRecap(question)).toBe(expected);
  });

  test('recaps only the current thread and omits replies from stale document revisions', async () => {
    const answer = 'We reviewed who handles enrollment and raised a question about the office move date.';
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: { answer } });
    try {
      mockPrisma.user.findUnique.mockResolvedValue(recapUser);
      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([
        { question: 'Hai', answer: 'Hello!', has_answer: true, model: 'system' },
        { question: 'Summerize this chat', answer: 'NOT_FOUND', has_answer: false, model: 'rag' },
        { question: 'What date is the move?', answer: 'It is on the 25th.', has_answer: true, model: 'rag',
          sources: [{ document_id: 'office-plan' }], context_document_versions: { 'office-plan': 3 } },
        { question: 'Who handles enrollment?', answer: 'Contact hr@example.test.', has_answer: true, model: 'rag',
          sources: [{ document_id: 'benefits' }], context_document_versions: { benefits: 1 } },
      ]);
      mockPrisma.$transaction.mockImplementationOnce((fn) => fn(mockPrisma)).mockImplementationOnce((fn) => fn(mockPrisma));
      mockPrisma.document.findMany.mockResolvedValueOnce([
        { id: 'benefits', access_version: 1 }, { id: 'office-plan', access_version: 4 },
      ]).mockResolvedValueOnce([{ id: 'benefits', access_version: 1 }]);
      mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'recap-1' });

      const result = await ask(screenshotQuery).set('Accept', 'text/event-stream').expect(200)
        .expect('Content-Type', /text\/event-stream/);
      const events = result.text.trim().split('\n\n');
      const recap = JSON.parse(events.at(-1).split('\n')[1].slice(6));
      expect(events[0]).toBe('event: progress\ndata: "recapping"');
      expect(recap).toMatchObject({ history_id: 'recap-1', pipeline: 'conversation', has_answer: true, answer });
      expect(result.text).not.toContain('25th');
      expect(mockPrisma.aiConversation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'conversation-1', user_id: recapUser.id, org_id: 'org-1', workspace_id: 'ws-1' },
      }));
      expect(mockPrisma.aiAnswerHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ conversation_id: 'conversation-1', user_id: recapUser.id, workspace_id: 'ws-1' }),
      }));
      expect(mockPrisma.aiAnswerHistory.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ context_document_versions: { benefits: 1 } }),
      }));
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/conversation\/recap$/), {
        final: true, previous: '', messages: [
          { role: 'user', text: 'What date is the move?' },
          { role: 'user', text: 'Who handles enrollment?' },
          { role: 'assistant', text: 'Contact [redacted email].' },
        ],
      }, expect.anything());
    } finally {
      post.mockRestore();
    }
  });

  test('reports an empty chat without requesting document access', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(recapUser);
    mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'recap-1' });
    const result = await ask('Summarize this chat').expect(200);
    expect(result.body.answer).toBe('There is no discussion to summarize yet.');
    expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
  });

  test('withholds a generated recap when document access changes during generation', async () => {
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({
      data: { answer: 'We reviewed a private document.' },
    });
    try {
      mockPrisma.user.findUnique.mockResolvedValue(recapUser);
      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([
        { question: 'What did we learn from the report?', answer: 'The report has a private finding.',
          has_answer: true, model: 'rag', sources: [{ document_id: 'report' }], context_document_versions: { report: 1 } },
      ]);
      mockPrisma.$transaction.mockImplementationOnce((fn) => fn(mockPrisma)).mockImplementationOnce((fn) => fn(mockPrisma));
      mockPrisma.document.findMany.mockResolvedValueOnce([{ id: 'report', access_version: 1 }]).mockResolvedValueOnce([]);

      await ask(query).expect(409, { error: 'Document access changed while summarizing this chat. Please retry.' });
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });
});

describe('Accessible document inventory', () => {
  test.each([
    'What all are the docs I have access to?',
    'What are all the docs i have access to?',
  ])('lists documents for a search-only user using natural wording: %s', async (query) => {
    const user = makeUser({ role: ROLE_INTERN, id: 'document-reader' });
    mockPrisma.user.findUnique.mockResolvedValue(user);
    mockPrisma.document.findMany.mockResolvedValue([{
      id: 'qa-policy',
      access_version: 1,
      filename: 'QA-policy.pdf',
      version_number: 2,
      department: { name: 'Engineering' },
    }]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'document-list-answer' });

    const result = await request(app).post('/ai/ask')
      .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: user.id }))
      .send({
        query,
        request_id: 'document-list-test',
        conversation_id: 'conversation-1',
        assistant_id: 'default-assistant',
        interactive: true,
      })
      .expect(200);

    expect(result.body.pipeline).toBe('metadata');
    expect(result.body.answer).toContain('QA-policy.pdf (Engineering) · v2');
    expect(mockPrisma.teamAssistant.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.document.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: 'Indexed' }),
    }));
  });

  test('corrects a clear typo in an accessible-document question', async () => {
    const user = makeUser({ role: ROLE_INTERN, id: 'document-reader-typo' });
    mockPrisma.user.findUnique.mockResolvedValue(user);
    mockPrisma.document.findMany.mockResolvedValue([]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'document-list-typo-answer' });

    const result = await request(app).post('/ai/ask')
      .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: user.id }))
      .send({
        query: 'What are the docs i have accesst o?',
        request_id: 'document-list-typo-test',
        conversation_id: 'conversation-1',
      })
      .expect(200);

    expect(result.body.pipeline).toBe('metadata');
    expect(result.body.interpreted_question).toBe('What are the docs i have access to?');
    expect(mockPrisma.document.findMany).toHaveBeenCalled();
  });

  test('sends accessible-document wording to claim verification when enabled', async () => {
    const user = makeUser({ role: ROLE_INTERN, id: 'document-reader-verify' });
    mockPrisma.user.findUnique.mockResolvedValue(user);
    mockPrisma.document.findMany.mockResolvedValue([]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'document-list-verified' });
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: {
      answer: 'No matching claim found.', sources: [], context_document_versions: {},
      model: 'text', has_answer: false,
    } });
    try {
      const response = await request(app).post('/ai/ask')
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: user.id }))
        .send({
          query: 'What docs can I access?',
          request_id: 'document-list-verify-test',
          conversation_id: 'conversation-1',
          verify_claim: true,
        })
        .expect(200);

      expect(response.body.pipeline).not.toBe('metadata');
      expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/ask$/),
        expect.objectContaining({ verify_claim: true }), expect.any(Object));
    } finally {
      post.mockRestore();
    }
  });
});

describe('Workspace-only Ask', () => {
  const asker = { ...makeUser(), id: 'workspace-asker' };
  const ask = (body) => request(app).post('/ai/ask')
    .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: asker.id }))
    .send({ request_id: 'workspace-ask-test', conversation_id: 'conversation-1', ...body });

  test('rejects requests for web search before forwarding an Ask request', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(asker);
    const post = jest.spyOn(require('axios'), 'post');
    try {
      const response = await ask({ query: 'Look up today’s weather', webSearchEnabled: true }).expect(403);
      expect(response.body.code).toBe('WEB_SEARCH_UNAVAILABLE');
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('answers a thank-you without searching documents or calling a provider', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(asker);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'chat-reply' });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      const response = await ask({ query: 'Thanks!' }).expect(200);
      expect(response.body).toMatchObject({
        model: 'system', sources: [], has_answer: true, answer: expect.stringContaining('welcome'),
      });
      expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('returns citation warnings with the answer and after reloading history', async () => {
    const sentence = 'The reimbursement limit is $120,000.';
    mockPrisma.user.findUnique.mockResolvedValue(asker);
    mockPrisma.$transaction.mockImplementationOnce((callback) => callback(mockPrisma));
    mockPrisma.document.findMany.mockResolvedValue([{ id: 'policy', access_version: 1, version_number: 1 }]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'warned-answer' });
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: {
      answer: sentence, model: 'text', has_answer: true, context_document_versions: { policy: 1 },
      sources: [{ id: 'chunk', document_id: 'policy', filename: 'policy.txt', page: 1 }],
      unsupported_sentences: [sentence],
    } });
    try {
      const answer = await ask({ query: 'How much is the reimbursement limit?' }).expect(200);
      expect(answer.body.unsupported_sentences).toEqual([sentence]);
      const saved = mockPrisma.aiAnswerHistory.create.mock.calls[0][0].data;
      expect(saved.unsupported_sentences).toEqual([sentence]);
      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{ id: 'warned-answer', ...saved }]);
      const history = await request(app).get('/ai/history').query({ conversation_id: 'conversation-1' })
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: asker.id })).expect(200);
      expect(history.body.entries[0].result.unsupported_sentences).toEqual([sentence]);
    } finally {
      post.mockRestore();
    }
  });

  test('stops streaming when document access changes between token releases', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    mockPrisma.$transaction.mockImplementation((callback) => callback(mockPrisma));
    mockPrisma.document.findMany
      .mockResolvedValueOnce([{ id: 'policy', access_version: 1, version_number: 1 }])
      .mockResolvedValueOnce([]);
    const upstream = Readable.from([
      'event: context\ndata: {"policy":1}\n\n',
      'event: token\ndata: "authorized section"\n\n',
      'event: token\ndata: "revoked section"\n\n',
      'event: citations\ndata: {"answer":"authorized section revoked section","has_answer":true,"sources":[],"context_document_versions":{"policy":1}}\n\n',
    ]);
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: upstream });
    try {
      const response = await ask({
        query: 'What does the policy say?',
        request_id: 'access-change-stream-test',
      }).set('Accept', 'text/event-stream').expect(200);

      expect(response.text).toContain('event: token\ndata: "authorized section"');
      expect(response.text).not.toContain('revoked section');
      expect(response.text).toContain('event: error\ndata: "Document access changed. Please try again."');
      expect(mockPrisma.document.findMany).toHaveBeenCalledTimes(2);
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
      mockPrisma.$transaction.mockReset();
    }
  });

  test.each([
    ['So how are u?', 'check_in'],
    ['Hey, how r u?', 'check_in'],
    ['hru', 'check_in'],
    ['thx', 'thanks'],
    ['What is the seach settings over here?', 'search_settings'],
    ['What are the roles?', 'roles'],
    ['What are all the roles in the test org?', 'roles'],
    ['How r u calculating carry-over leave?', null],
  ])('recognizes conversational shorthand in %s', (query, intent) => {
    expect(workspaceChatIntent(query)).toBe(intent);
  });

  test('explains Ask search settings without searching workspace documents', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...asker, role: ROLE_INTERN });
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'search-settings-help' });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      const response = await ask({ query: 'What is the seach settings over here?' }).expect(200);
      expect(response.body).toMatchObject({
        pipeline: 'chat', sources: [], answer: expect.stringContaining('sliders button beside Ask'),
      });
      expect(response.body.answer).toContain('only indexed documents you can access');
      expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('denies role-list questions to document-search-only users without querying roles', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...asker, role: ROLE_INTERN });
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'roles-denied' });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      const response = await ask({ query: 'What are the roles?' }).expect(200);
      expect(response.body.answer).toContain('do not have permission to view organization roles');
      expect(mockPrisma.organizationRole.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('lists only roles visible to a user with role-list permission', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...asker, role: {
        ...ROLE_INTERN, scope: 'department', department_id: 'dept-1',
        permissions: ['documents:search', 'roles:manage'],
      },
    });
    mockPrisma.organizationRole.findMany.mockResolvedValue([
      { name: 'HR', scope: 'department', department: { name: 'People' } },
    ]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'roles-listed' });
    const response = await ask({ query: 'What are the roles?' }).expect(200);
    expect(response.body.answer).toContain('HR (People department)');
    expect(mockPrisma.organizationRole.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        org_id: 'org-1',
        OR: [
          { scope: 'organization' },
          { scope: 'department', department_id: { in: ['dept-1'] } },
        ],
      },
    }));
    expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
  });

  test('answers organization role questions for an owner without document retrieval', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ id: asker.id, isOwner: true }));
    mockPrisma.organizationRole.findMany.mockResolvedValue([
      { name: 'Owner', scope: 'organization', department: null },
      { name: 'HR', scope: 'department', department: { name: 'People' } },
    ]);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'owner-roles-listed' });
    const response = await ask({ query: 'What are all the roles in the test org?' }).expect(200);
    expect(response.body.answer).toContain('Owner (organization-wide)');
    expect(response.body.answer).toContain('HR (People department)');
    expect(mockPrisma.organizationRole.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { org_id: 'org-1' },
    }));
    expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
  });

  test('answers the screenshot prompt and reloads it without a document warning', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(asker);
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'check-in' });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      await ask({ query: 'So how are u' }).expect(200).expect(({ body }) => {
        expect(body).toMatchObject({ pipeline: 'chat', sources: [], answer: expect.stringContaining('ready to help') });
      });
      const saved = mockPrisma.aiAnswerHistory.create.mock.calls[0][0].data;
      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{ id: 'check-in', ...saved }]);
      await request(app).get('/ai/history').query({ conversation_id: 'conversation-1' })
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: asker.id }))
        .expect(200).expect(({ body }) => {
          expect(body.entries[0].result).toMatchObject({ pipeline: 'chat', answer_summary: '' });
        });
      expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('reloads verified answers with the current document edition', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(asker);
    const reviewBy = new Date(Date.now() + 86400000);
    mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{
      id: 'verified-history',
      question: 'What does the policy say?',
      answer: 'The policy answer.',
      sources: [{ document_id: 'policy', filename: 'policy.pdf', version_number: 2 }],
      context_document_versions: {},
      model: 'qwen',
      has_answer: true,
      verified_at: new Date(),
      review_by: reviewBy,
      created_at: new Date(),
    }]);
    mockPrisma.document.findMany.mockResolvedValue([{
      id: 'policy', version_number: 2, access_version: 1,
    }]);
    const response = await request(app).get('/ai/history').query({ conversation_id: 'conversation-1' })
      .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: asker.id })).expect(200);
    expect(response.body.entries[0].result.verification).toMatchObject({ status: 'verified' });
  });

  test('handles a short check-in in SQL mode without running a query', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ ...asker, role: { ...asker.role, permissions: ['data:query'] } });
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'sql-check-in' });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: asker.id }))
        .send({ question: 'hru?', conversation_id: 'conversation-1', data_source_id: 'sales' }).expect(200);
      expect(response.body).toMatchObject({
        pipeline: 'chat', sql: null, summary: expect.stringContaining('ready to help'),
      });
      expect(mockPrisma.aiAnswerHistory.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ model: 'sql-chat', sql: null }),
      }));
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });
});

describe('GET /ai/documents/queue-status', () => {
  const status = (ids) => request(app).get('/ai/documents/queue-status').query({ ids })
    .set('Authorization', 'Bearer ' + sign(payload));

  test('returns live indexing status only for the current uploader and workspace', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const documents = [{ id: 'doc-1', status: 'Indexed', stage: 'Complete', progress: 100,
      ingestion_job: { status: 'Complete' } }];
    mockPrisma.document.findMany.mockResolvedValue(documents);

    await status('doc-1,doc-1,doc-2').expect(200, { documents });
    expect(mockPrisma.document.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        uploaded_by: 'user-1', id: { in: ['doc-1', 'doc-2'] },
        department: { workspace: { id: 'ws-1', org_id: 'org-1' } },
      }),
      select: { id: true, status: true, stage: true, progress: true, ingestion_job: { select: { status: true } } },
    });
  });

  test('requires upload permission and rejects invalid document IDs before querying', async () => {
    mockPrisma.user.findUnique.mockResolvedValueOnce(makeUser({ role: ROLE_INTERN }))
      .mockResolvedValueOnce(makeUser());
    await status('doc-1').expect(403);
    await status('doc-1,').expect(400);
    expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /ai/sql/sources', () => {
  const getSources = () => request(app).get('/ai/sql/sources')
    .set('Authorization', 'Bearer ' + sign(payload));

  test('filters by workspace and by grants that allow at least one column', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({
      role: { ...ROLE_MANAGER, permissions: ['data:query'] },
    }));
    const sources = [{ id: 'sales', name: 'Sales' }];
    mockPrisma.dataSource.findMany.mockResolvedValue(sources);

    await getSources().expect(200, { data_sources: sources });
    expect(mockPrisma.dataSource.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        is_active: true,
        authorization_mode: { not: 'UNCONFIGURED' },
        workspace_id: 'ws-1',
        workspace: { org_id: 'org-1' },
        table_grants: {
          some: {
            role_id: 'role-manager',
            role: { org_id: 'org-1' },
            OR: [{ all_columns: true }, { columns: { some: {} } }],
          },
        },
      },
      select: { id: true, name: true },
    }));
  });

  test('lets owners list their workspace sources without role grants', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    mockPrisma.dataSource.findMany.mockResolvedValue([]);

    await getSources().expect(200, { data_sources: [] });
    expect(mockPrisma.dataSource.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspace_id: 'ws-1',
        workspace: { org_id: 'org-1' },
        is_active: true,
        authorization_mode: { not: 'UNCONFIGURED' },
      },
    }));
  });

  test('denies a role pending scope review before listing sources', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({
      role: { ...ROLE_MANAGER, permissions: ['data:query'], scope_review_required: true },
    }));

    await getSources().expect(403).expect(({ body }) => {
      expect(body.code).toBe('ROLE_SCOPE_REVIEW_REQUIRED');
    });
    expect(mockPrisma.dataSource.findMany).not.toHaveBeenCalled();
  });
});

describe('POST /ai/sql/ask', () => {
  const body = { question: 'How many orders?', data_source_id: 'orders' };
  const emptyResult = { columns: [], rows: [], truncated: false, chart_hint: null };
  const connection = { host: 'fixture.test', port: 5432, database: 'fixture', user: 'reader', password: 'sample only' };
  const table_grants = [{
    schema_name: 'public', table_name: 'orders', all_columns: false,
    columns: [{ column_name: 'id' }],
  }];
  beforeEach(() => {
    process.env.SQL_SOURCE_ALLOWED_HOSTS = 'fixture.test';
    const { password, ...fields } = connection;
    mockPrisma.dataSource.findFirst.mockReset().mockResolvedValue({
      ...fields,
      encrypted_password: encryptToken(password),
      authorization_mode: 'DEDICATED_SOURCE',
      is_active: true,
      policy_version: 1,
      table_grants,
      row_policies: [],
    });
  });

  test('denies document-only roles before reaching the SQL service', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: ROLE_INTERN }));
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: {} });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`).send(body).expect(403);
      expect(post).not.toHaveBeenCalled();
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test.each([false, true])('mapped SQL needs a row mapping for every rule (owner=%s)', async (isOwner) => {
    const role = { ...ROLE_MANAGER, permissions: ['data:query'] };
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role, isOwner, id: 'row-policy-check-user' }));
    const { password, ...fields } = connection;
    mockPrisma.dataSource.findFirst.mockResolvedValue({
      ...fields,
      encrypted_password: encryptToken(password),
      authorization_mode: 'MAPPED_ROW_POLICY',
      is_active: true,
      policy_version: 1,
      table_grants,
      row_policies: [
        { schema_name: 'public', table_name: 'orders', column_name: 'team',
          scope_type: 'department', scope_id: 'dept-1', external_value: 'finance' },
        { schema_name: 'public', table_name: 'orders', column_name: 'segment',
          scope_type: 'role', scope_id: 'other-role', external_value: 'corporate' },
      ],
    });
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: emptyResult });
    try {
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: 'row-policy-check-user' })).send(body).expect(409);
      expect(response.body.code).toBe('SQL_ROW_POLICY_REQUIRED');
      expect(response.body.error).toContain('matching row-policy values');
      expect(post).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('an Owner can query with complete mapped row policies and gets guidance on invalid SQL', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true, id: 'row-policy-check-user' }));
    const { password, ...fields } = connection;
    mockPrisma.dataSource.findFirst.mockResolvedValue({
      ...fields,
      encrypted_password: encryptToken(password),
      authorization_mode: 'MAPPED_ROW_POLICY',
      is_active: true,
      policy_version: 1,
      row_policies: [{
        schema_name: 'public', table_name: 'orders', column_name: 'tenant',
        scope_type: 'organization', scope_id: 'org-1', external_value: 'company',
      }],
    });
    const post = jest.spyOn(require('axios'), 'post')
      .mockResolvedValueOnce({ data: emptyResult })
      .mockRejectedValueOnce({ response: { status: 502, data: { detail: 'Generated SQL failed validation' } } });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: 'row-policy-check-user' })).send(body).expect(200);
      expect(post.mock.calls[0][1].source.row_policies[0].rules[0].values).toEqual(['company']);
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign({ ...payload, user_id: 'row-policy-check-user' })).send(body).expect(422);
      expect(response.body.code).toBe('SQL_VALIDATION_FAILED');
      expect(response.body.error).toContain('Mapped row policies also apply to Owners');
    } finally {
      post.mockRestore();
    }
  });

  test('saves a completed SQL answer and returns it from scoped history', async () => {
    const role = { ...ROLE_MANAGER, permissions: ['data:query'] };
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role }));
    const result = {
      sql: 'SELECT count(*) FROM orders',
      summary: 'Returned 1 row.',
      ...emptyResult,
      columns: ['count', 'contact_email', 'phone'],
      rows: [{ count: 3, contact_email: 'person@example.test', phone: 4155550132 }],
      row_count: 1,
      interpreted_question: 'How many orders are there?',
    };
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    const created_at = new Date('2026-12-09T00:00:00Z');
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'history-1', created_at });

    try {
      const fresh = await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`).send(body).expect(200);
      const maskedRows = [{ count: 3, contact_email: '[redacted email]', phone: '[redacted phone]' }];
      expect(fresh.body.rows).toEqual(maskedRows);
      expect(fresh.body.interpreted_question).toBe(result.interpreted_question);
      const { data } = mockPrisma.aiAnswerHistory.create.mock.calls[0][0];
      expect(data).toEqual({
        request_id: expect.any(String), conversation_id: 'conversation-1',
        user_id: 'user-1', question: body.question,
        answer: result.summary, sql: result.sql, org_id: 'org-1', workspace_id: 'ws-1',
        query_department_id: 'dept-1',
        query_role_id: 'role-manager',
        latency_ms: expect.any(Number),
        sql_result: {
          authorization: { source_id: 'orders', fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) },
          columns: result.columns,
          rows: result.rows,
          row_count: result.row_count,
          truncated: result.truncated,
          chart_hint: result.chart_hint,
          interpreted_question: result.interpreted_question,
        },
        sources: [], model: '', has_answer: true,
      });
      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{ ...data, id: 'history-1', created_at }]);

      const history = await request(app).get('/ai/history')
        .set('Authorization', `Bearer ${sign(payload)}`).expect(200);
      expect(mockPrisma.aiAnswerHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { user_id: 'user-1', OR: [
          { sql: { not: null }, org_id: 'org-1', workspace_id: 'ws-1' },
          { sql: null, model: { in: ['sql-chat', ''] }, org_id: 'org-1', workspace_id: 'ws-1' },
        ] },
      }));
      expect(history.body.entries[0]).toMatchObject({
        query: body.question,
        result: {
          sql: result.sql,
          answer: result.summary,
          sources: [],
          columns: result.columns,
          rows: maskedRows,
          row_count: result.row_count,
          truncated: result.truncated,
          chart_hint: result.chart_hint,
          interpreted_question: result.interpreted_question,
        },
      });

      mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([
        { ...data, id: 'legacy-history', created_at, sql_result: null },
      ]);
      const legacyHistory = await request(app).get('/ai/history')
        .set('Authorization', `Bearer ${sign(payload)}`).expect(200);
      expect(legacyHistory.body.entries).toEqual([]);

      const currentSource = await mockPrisma.dataSource.findFirst();
      const changedPolicies = [
        { ...currentSource, table_grants: [] },
        { ...currentSource, table_grants: [{ ...table_grants[0], columns: [{ column_name: 'status' }] }] },
        { ...currentSource, row_policies: [{
          schema_name: 'public', table_name: 'orders', column_name: 'department_id',
          scope_type: 'department', scope_id: 'dept-1', external_value: 'another-department',
        }] },
      ];
      for (const changedSource of changedPolicies) {
        mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([{ ...data, id: 'history-1', created_at }]);
        mockPrisma.dataSource.findFirst.mockResolvedValue(changedSource);
        const revoked = await request(app).get('/ai/history')
          .set('Authorization', 'Bearer ' + sign(payload)).expect(200);
        expect(revoked.body.entries).toEqual([]);
      }
    } finally {
      post.mockRestore();
    }
  });

  test('limits document-only users to document history', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: ROLE_INTERN }));
    mockPrisma.aiAnswerHistory.findMany.mockResolvedValue([]);
    await request(app).get('/ai/history')
      .set('Authorization', `Bearer ${sign(payload)}`).expect(200);
    expect(mockPrisma.aiAnswerHistory.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { user_id: 'user-1', OR: [{ sql: null }] },
    }));
  });

  test.each([false, true])('uses the authenticated tenant for a permitted role (owner=%s)', async (isOwner) => {
    const role = { ...ROLE_MANAGER, permissions: isOwner ? [] : ['data:query'] };
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role, isOwner }));
    const rows = isOwner ? [{ id: 1 }] : [];
    const result = {
      ...emptyResult, sql: 'SELECT id FROM orders', summary: 'Order IDs',
      columns: ['id'], rows, row_count: rows.length,
    };
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    const created_at = '2026-12-09T00:00:00.000Z';
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'history-1', created_at });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`)
        .send({ ...body, tenant: { org_id: 'other-org', workspace_id: 'other-workspace' } })
        .expect(200, {
          ...result, history_id: 'history-1', conversation_id: 'conversation-1', created_at,
        });
      expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/sql\/ask$/), {
        ...body,
        tenant: {
          org_id: 'org-1',
          workspace_id: 'ws-1',
          department_ids: ['dept-1'],
          role_id: 'role-manager',
        },
        source: {
          connection,
          grants: isOwner ? null : [{ schema_name: 'public', table_name: 'orders', columns: ['id'] }],
          authorization_mode: 'DEDICATED_SOURCE',
          policy_version: 1,
          row_policies: [],
        },
      }, expect.any(Object));
      expect(mockPrisma.dataSource.findFirst).toHaveBeenCalledWith({
        where: { id: 'orders', workspace_id: 'ws-1', workspace: { org_id: 'org-1' } },
        select: isOwner
          ? expect.not.objectContaining({ table_grants: expect.anything() })
          : expect.objectContaining({
            table_grants: expect.objectContaining({ where: { role_id: 'role-manager', role: { org_id: 'org-1' } } }),
          }),
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(2);
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'search', resource_type: 'search' }),
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          org_id: 'org-1',
          workspace_id: 'ws-1',
          actor_id: 'user-1',
          action: 'sql.query',
          resource_type: 'data_source',
          resource_id: 'orders',
          metadata: { row_count: result.row_count },
        }),
      });
    } finally {
      post.mockRestore();
    }
  });

  test('denies a permitted role with no table or column grants before calling the AI service', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({
      role: { ...ROLE_INTERN, permissions: ['data:query'] },
    }));
    mockPrisma.dataSource.findFirst.mockResolvedValue({
      authorization_mode: 'DEDICATED_SOURCE',
      is_active: true,
      table_grants: [{ ...table_grants[0], columns: [] }],
    });
    const post = jest.spyOn(require('axios'), 'post');
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign(payload)).send(body).expect(403);
      expect(post).not.toHaveBeenCalled();
      expect(mockPrisma.dataSource.findFirst.mock.calls[0][0].select.table_grants.where.role_id).toBe('role-intern');
    } finally {
      post.mockRestore();
    }
  });

  test('does not record a null-SQL stub response as an executed query', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const result = { ...emptyResult, sql: null, row_count: 0 };
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`).send(body).expect(200, result);
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  const chartResult = {
    columns: ['region', 'total'],
    rows: [{ region: 'North', total: 42 }],
    truncated: true,
    chart_hint: { type: 'bar', label_column: 'region', value_column: 'total' },
  };

  test('reports a gateway timeout without recording a SQL result', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const post = jest.spyOn(require('axios'), 'post').mockRejectedValue({ code: 'ECONNABORTED' });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign(payload)).send(body)
        .expect(504, { error: 'SQL query timed out' });
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test.each([100, 101])('enforces the AI result row contract for %d rows', async (count) => {
    const isValid = count === 100;
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'history-1' });
    const result = {
      ...emptyResult, sql: 'SELECT id FROM orders', columns: ['id'], row_count: count,
      rows: Array.from({ length: count }, (_, id) => ({ id })), truncated: isValid,
    };
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    try {
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', 'Bearer ' + sign(payload)).send(body)
        .expect(isValid ? 200 : 502);
      if (isValid) {
        expect(response.body.rows).toHaveLength(100);
        expect(mockPrisma.aiAnswerHistory.create.mock.calls[0][0].data.sql_result.rows)
          .toHaveLength(100);
      } else {
        expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
        expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
      }
    } finally {
      post.mockRestore();
    }
  });

  test('returns a valid chart result unchanged', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: chartResult });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`).send(body).expect(200, chartResult);
    } finally {
      post.mockRestore();
    }
  });

  test.each([
    ['non-object result', null],
    ['missing columns', {
      ...emptyResult, columns: undefined, sql: 'SELECT id FROM orders', row_count: 0,
    }],
    ['duplicate columns', { ...emptyResult, columns: ['total', 'total'] }],
    ['non-string column', { ...emptyResult, columns: [1] }],
    ['missing rows', { ...emptyResult, rows: undefined }],
    ['array row', { ...emptyResult, rows: [[1]] }],
    ['missing row key', { ...chartResult, rows: [{ region: 'North' }] }],
    ['extra row key', { ...emptyResult, columns: ['total'], rows: [{ total: null, extra: 1 }] }],
    ['non-boolean truncated', { ...emptyResult, truncated: 'false' }],
    ['missing chart hint', { ...emptyResult, chart_hint: undefined }],
    ['unsupported chart type', { ...chartResult, chart_hint: { ...chartResult.chart_hint, type: 'scatter' } }],
    ['unknown chart column', { ...chartResult, chart_hint: { ...chartResult.chart_hint, value_column: 'other' } }],
    ['non-numeric chart value', { ...chartResult, rows: [{ region: 'North', total: '42' }] }],
  ])('returns 502 for %s', async (_name, result) => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    try {
      await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`).send(body)
        .expect(502, { error: 'SQL query service returned an invalid result' });
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('returns structured NO_AUTHORIZED_TABLE error on 422 from ai-service', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const post = jest.spyOn(require('axios'), 'post').mockRejectedValue({
      response: { status: 422, data: { detail: { code: 'NO_AUTHORIZED_TABLE', message: 'No table' } } },
    });
    try {
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`)
        .send({ ...body, question: 'What u got?' })
        .expect(422);
      expect(response.body.code).toBe('NO_AUTHORIZED_TABLE');
      expect(response.body.error).toContain('What tables do I have access to?');
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });

  test('saves intent-gate schema response without sql.query audit log and forwards conversation_history', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ isOwner: true }));
    const result = {
      ...emptyResult,
      sql: null,
      row_count: 0,
      intent: 'schema_question',
      summary: 'You have access to 1 table: public.orders',
    };
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({ data: result });
    const created_at = '2026-12-09T00:00:00.000Z';
    mockPrisma.aiAnswerHistory.create.mockResolvedValue({ id: 'history-schema', created_at });
    try {
      const historyTurn = { question: 'What u got?', error: 'No matching table found' };
      const response = await request(app).post('/ai/sql/ask')
        .set('Authorization', `Bearer ${sign(payload)}`)
        .send({
          ...body,
          question: 'What tables do I have access to?',
          conversation_history: [historyTurn],
        })
        .expect(200);
      expect(response.body).toMatchObject({
        ...result,
        history_id: 'history-schema',
        conversation_id: 'conversation-1',
        created_at,
      });
      expect(post.mock.calls[0][1].conversation_history).toEqual([historyTurn]);
      expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'search', resource_type: 'search' }),
      });
      expect(mockPrisma.aiAnswerHistory.create).toHaveBeenCalledTimes(1);
    } finally {
      post.mockRestore();
    }
  });
});

describe('CSV and XLSX query authorization', () => {
  const query = () => request(app).post('/ai/documents/doc-1/spreadsheet-query')
    .set('Authorization', 'Bearer ' + sign(payload))
    .send({ sql: 'SELECT * FROM records', version_number: 2 });

  test('requires the unmasked document permission before reading data', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    mockPrisma.document.findFirst.mockClear();
    await query().expect(403);
    expect(mockPrisma.document.findFirst).not.toHaveBeenCalled();
  });

  test('rechecks the permission after querying the authorized retained edition', async () => {
    const role = { ...ROLE_MANAGER, permissions: [...ROLE_MANAGER.permissions, 'documents:view_pii'] };
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(makeUser({ role }))
      .mockResolvedValueOnce(makeUser());
    mockPrisma.$transaction.mockImplementationOnce((fn) => fn(mockPrisma));
    mockPrisma.document.findFirst.mockResolvedValueOnce({
      id: 'doc-1', filename: 'orders.csv', file_type: 'csv', version_number: 2, access_version: 5,
      storage_key: '11111111-1111-1111-1111-111111111111.csv',
    });
    const fs = require('fs/promises');
    const stat = jest.spyOn(fs, 'stat').mockResolvedValueOnce({ size: 12 });
    const read = jest.spyOn(fs, 'readFile').mockResolvedValueOnce(Buffer.from('name\nprivate\n'));
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValueOnce({ data: { rows: [{ name: 'private' }] } });
    try {
      await query().expect(409);
      expect(mockPrisma.document.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          id: 'doc-1', department: { workspace: { id: 'ws-1', org_id: 'org-1' } },
          department_id: { in: ['dept-1'] },
        }),
      }));
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      stat.mockRestore();
      read.mockRestore();
      post.mockRestore();
    }
  });
});

describe('POST /ai/authorize-context', () => {
  const postContext = (document_ids) => request(app).post('/ai/authorize-context')
    .set('Authorization', `Bearer ${sign(payload)}`)
    .send({ document_ids });

  test('returns only documents authorized by the internal document policy', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    mockPrisma.document.findMany.mockResolvedValue([
      { id: 'doc-1', access_version: 3 },
    ]);

    await postContext(['doc-1', 'doc-2']).expect(200, {
      documents: { 'doc-1': 3 },
    });
    expect(mockPrisma.document.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['doc-1', 'doc-2'] },
        source_acl_source_id: null,
        department: { workspace: { id: 'ws-1', org_id: 'org-1' } },
        department_id: { in: ['dept-1'] },
        OR: [
          {
            folder_id: null,
            allowed_roles: { some: { role_id: 'role-manager' } },
          },
          {
            inherits_folder_permissions: true,
            folder: { allowed_roles: { some: { role_id: 'role-manager' } } },
          },
          {
            inherits_folder_permissions: false,
            allowed_roles: { some: { role_id: 'role-manager' } },
          },
          {
            access_requests: {
              some: {
                requester_id: 'user-1',
                org_id: 'org-1',
                workspace_id: 'ws-1',
                state: 'Approved',
              },
            },
          },
        ],
      },
      select: { id: true, access_version: true },
    });
  });

  test('rejects duplicate or oversized identity lists before querying documents', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    await postContext(['doc-1', 'doc-1']).expect(400);
    await postContext(Array.from({ length: 101 }, (_, index) => `doc-${index}`)).expect(400);
    expect(mockPrisma.document.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /admin/audit', () => {
  const auditRole = { ...ROLE_MANAGER, permissions: ['audit:view'] };

  test('keeps audit results isolated for callers from both organizations', async () => {
    const members = new Map([['user-1', 'org-1'], ['user-2', 'org-2']]);
    const rows = [
      { id: 'row-1', org_id: 'org-1' },
      { id: 'row-2', org_id: 'org-2' },
    ];
    const role = { ...ROLE_MANAGER, permissions: ['audit:view'] };
    mockPrisma.user.findUnique.mockImplementation(async ({ where }) => {
      const orgId = members.get(where.id);
      if (!orgId) return null;
      const user = makeUser({ role });
      return {
        ...user,
        id: where.id,
        department: {
          ...user.department,
          workspace: { ...user.department.workspace, org_id: orgId },
        },
      };
    });
    mockPrisma.auditLog.findMany.mockImplementation(async ({ where }) =>
      rows.filter((row) => row.org_id === where.org_id)
    );

    for (const [userId, ownOrg, otherOrg] of [
      ['user-1', 'org-1', 'org-2'],
      ['user-2', 'org-2', 'org-1'],
    ]) {
      await request(app).get('/admin/audit').query({ org_id: otherOrg })
        .set('Authorization', 'Bearer ' + sign({ user_id: userId }))
        .expect(200, { rows: rows.filter((row) => row.org_id === ownOrg), nextCursor: null });
    }
  });

  test('returns audit rows across the caller organization and ignores supplied org IDs', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: auditRole }));
    const rows = [
      { id: 'our-row', org_id: 'org-1', workspace_id: 'ws-1' },
      { id: 'our-other-workspace-row', org_id: 'org-1', workspace_id: 'ws-2' },
      { id: 'other-org-row', org_id: 'org-2', workspace_id: 'ws-3' },
      { id: 'unscoped-row', org_id: null, workspace_id: null },
    ];
    mockPrisma.auditLog.findMany.mockImplementation(async ({ where }) =>
      rows.filter((row) => row.org_id === where.org_id));

    const res = await request(app).get('/admin/audit?org_id=org-2')
      .set('Authorization', `Bearer ${sign({ ...payload, org_id: 'org-2' })}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ rows: rows.slice(0, 2), nextCursor: null });
    expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
      where: { org_id: 'org-1' },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 101,
    });
  });

  test('pages through timestamp ties even if the boundary row disappears', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: auditRole }));
    const timestamp = new Date('2026-11-02T00:00:00.000Z');
    const older = new Date('2026-11-01T00:00:00.000Z');
    let rows = [
      { id: 'e', org_id: 'org-1', created_at: timestamp },
      { id: 'd', org_id: 'org-1', created_at: timestamp },
      { id: 'c', org_id: 'org-1', created_at: timestamp },
      { id: 'b', org_id: 'org-2', created_at: timestamp },
      { id: 'a', org_id: 'org-1', created_at: older },
    ];
    mockPrisma.auditLog.findMany.mockImplementation(async ({ where, take }) => {
      expect(where.created_at).toEqual({ gte: older });
      const eligible = rows.filter((row) => row.org_id === where.org_id);
      if (!where.AND) return eligible.slice(0, take);
      const [{ created_at: bound, OR: [earlier, tied] }] = where.AND;
      expect(bound.lte).toEqual(tied.created_at);
      return eligible.filter((row) =>
        row.created_at < earlier.created_at.lt ||
        (+row.created_at === +tied.created_at && row.id < tied.id.lt)
      ).slice(0, take);
    });
    const token = sign(payload);
    const first = await request(app).get('/admin/audit')
      .query({ limit: 2, from: '2026-11-01' })
      .set('Authorization', `Bearer ${token}`);
    expect(first.status).toBe(200);
    expect(first.body.rows.map(({ id }) => id)).toEqual(['e', 'd']);
    expect(first.body.nextCursor).toEqual(expect.any(String));

    rows = [
      { id: 'newer', org_id: 'org-1', created_at: new Date('2026-11-03T00:00:00.000Z') },
      ...rows.filter(({ id }) => id !== 'd'),
    ];
    const second = await request(app).get('/admin/audit')
      .query({ limit: 2, cursor: first.body.nextCursor, from: '2026-11-01' })
      .set('Authorization', `Bearer ${token}`);
    expect(second.status).toBe(200);
    expect(second.body.rows.map(({ id }) => id)).toEqual(['c', 'a']);
    expect(second.body.nextCursor).toBeNull();
  });

  test.each(['limit=0', 'limit=101', 'limit=2.5', 'limit=1&limit=2', 'cursor=invalid'])(
    'rejects invalid pagination query %s before querying the audit log',
    async (query) => {
      mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: auditRole }));
      const res = await request(app).get(`/admin/audit?${query}`)
        .set('Authorization', `Bearer ${sign(payload)}`);
      expect(res.status).toBe(400);
      expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
    }
  );

  test('returns 403 without audit:view and skips the audit query', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());

    const res = await request(app).get('/admin/audit')
      .set('Authorization', `Bearer ${sign(payload)}`);

    expect(res.status).toBe(403);
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  test('downloads the newest 1000 matching audit rows as safe CSV', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: auditRole }));
    mockPrisma.auditLog.findMany.mockImplementation(async ({ take }) =>
      Array.from({ length: 1001 }, (_, index) => ({
        id: String(index), action: 'search', actor_email: '=1+1',
        metadata: { question: 'A "quote", with a comma' },
      })).slice(0, take));
    const response = await request(app).get('/admin/audit/export').query({
      actor_id: 'user-1', action: 'search', resource_type: 'search', resource_id: 'search-1',
      from: '2026-12-01', to: '2026-12-02T12:00:00Z', org_id: 'org-2', limit: '5000',
    }).set('Authorization', `Bearer ${sign(payload)}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/csv/);
    expect(response.headers['content-disposition']).toBe('attachment; filename="audit-logs.csv"');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.text.trimEnd().split('\r\n')).toHaveLength(1001);
    expect(response.text).toContain("\"'=1+1\"");
    expect(response.text).toContain('""question""');
    expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
      where: {
        org_id: 'org-1', actor_id: 'user-1', action: 'search', resource_type: 'search',
        resource_id: 'search-1',
        created_at: { gte: new Date('2026-12-01'), lte: new Date('2026-12-02T12:00:00Z') },
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 1000,
    });
  });

  test('rejects malformed export filters before reading the audit log', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: auditRole }));
    const response = await request(app).get('/admin/audit/export?action=a&action=b')
      .set('Authorization', `Bearer ${sign(payload)}`);

    expect(response.status).toBe(400);
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  test('denies export without audit:view', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const response = await request(app).get('/admin/audit/export')
      .set('Authorization', `Bearer ${sign(payload)}`);

    expect(response.status).toBe(403);
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  test('returns 403 when authentication cannot resolve an organization ID', async () => {
    const user = makeUser({ role: auditRole });
    delete user.department.workspace.org_id;
    mockPrisma.user.findUnique.mockResolvedValue(user);

    const res = await request(app).get('/admin/audit')
      .set('Authorization', `Bearer ${sign(payload)}`);

    expect(res.status).toBe(403);
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });
});

describe('Auth middleware', () => {
  test('attaches the validated session version for authenticated stateful flows', async () => {
    const sessionVersion = 4;
    mockPrisma.user.findUnique.mockResolvedValue({
      ...makeUser(),
      session_version: sessionVersion,
    });
    const req = {
      headers: { authorization: `Bearer ${sign({ user_id: 'user-1', session_version: sessionVersion })}` },
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();

    await authenticate(req, res, next);

    expect(req.sessionVersion).toBe(sessionVersion);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test('valid token -> 200 on /auth/me', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${sign(payload)}`);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('Manager');
  });

  test('missing token -> 401', async () => {
    const res = await request(app).get('/auth/me');
    expect(res.status).toBe(401);
  });

  test('expired token -> 401', async () => {
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${sign(payload, { expiresIn: '-1s' })}`);
    expect(res.status).toBe(401);
  });

  test('tampered token -> 401', async () => {
    const tampered = sign(payload).slice(0, -5) + 'XXXXX';
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
  });

  test('Intern -> 403 on admin route', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: ROLE_INTERN }));
    const res = await request(app)
      .get('/admin/users')
      .set('Authorization', `Bearer ${sign({ ...payload, role: 'Intern' })}`);
    expect(res.status).toBe(403);
  });

  test('Manager -> 403 on admin route', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const res = await request(app)
      .get('/admin/users')
      .set('Authorization', `Bearer ${sign(payload)}`);
    expect(res.status).toBe(403);
  });
});

describe('Login protection', () => {
  test.each([
    ['success', undefined, 200, {}],
    ['failure', 'wrong_password', 401, {}],
    ['failure', 'unknown_email', 401, null],
    ['failure', 'missing_credentials', 400, null],
    ['failure', 'account_deactivated', 403, { active: false }],
    ['lockout', 'lockout_started', 401, { failed_login_attempts: 4 }],
    ['lockout', 'account_locked', 401, { locked_until: new Date('2099-01-01') }],
  ])('writes one %s audit row (%s)', async (status, reason, httpStatus, userFields) => {
    const email = `${reason || 'success'}@test.com`;
    const user = userFields && {
      ...makeUser(),
      email,
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 0,
      locked_until: null,
      ...userFields,
    };
    mockPrisma.user.findUnique.mockResolvedValue(user);
    let password = 'Password1!';
    if (reason === 'wrong_password' || reason === 'lockout_started') password = 'wrong';
    if (reason === 'missing_credentials') password = undefined;

    const res = await request(app).post('/auth/login')
      .set('X-Request-Id', 'login-audit-test')
      .set('User-Agent', 'auth-test')
      .send({ email, password });

    expect(res.status).toBe(httpStatus);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: `login.${status}`,
        status,
        actor_id: user?.id,
        actor_email: user?.email,
        org_id: user?.department.workspace.org_id,
        workspace_id: user?.department.workspace_id,
        resource_type: 'user',
        resource_id: user?.id,
        metadata: reason ? { status, reason } : { status },
        ip: expect.any(String),
        user_agent: 'auth-test',
        request_id: 'login-audit-test',
      }),
    });
  });

  test('unknown emails and wrong passwords both run a bcrypt comparison at the same cost', async () => {
    const passwordHash = bcrypt.hashSync('Password1!', 10);
    mockPrisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...makeUser(),
      password_hash: passwordHash,
      failed_login_attempts: 0,
      locked_until: null,
    });
    const compare = jest.spyOn(bcrypt, 'compare');

    try {
      const unknown = await request(app).post('/auth/login')
        .send({ email: 'unknown@test.com', password: 'wrong' });
      const known = await request(app).post('/auth/login')
        .send({ email: 'a@test.com', password: 'wrong' });

      expect(unknown.status).toBe(401);
      expect(known.status).toBe(401);
      expect(unknown.body).toEqual(known.body);
      expect(compare).toHaveBeenCalledTimes(2);
      const [[unknownPassword, dummyHash], [knownPassword, storedHash]] = compare.mock.calls;
      expect(unknownPassword).toBe('wrong');
      expect(knownPassword).toBe('wrong');
      expect(storedHash).toBe(passwordHash);
      expect(dummyHash).toMatch(/^\$2[aby]\$10\$[./A-Za-z0-9]{53}$/);
      expect(bcrypt.getRounds(dummyHash)).toBe(bcrypt.getRounds(storedHash));
    } finally {
      compare.mockRestore();
    }
  });

  test('unknown, locked, and wrong-password logins return the same response', async () => {
    const user = {
      ...makeUser(),
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 0,
      locked_until: null,
    };
    const lockedUntil = new Date(Date.now() + 60_000);
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...user, locked_until: lockedUntil })
      .mockResolvedValueOnce(user);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      for (const [email, password] of [
        ['unknown@test.com', 'wrong'],
        [user.email, 'Password1!'],
        [user.email, 'wrong'],
      ]) {
        const res = await request(app).post('/auth/login').send({ email, password });
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      }
      expect(warn.mock.calls.map(([, details]) => details)).toEqual([
        { reason: 'unknown_email' },
        { reason: 'account_locked', user_id: user.id, locked_until: lockedUntil },
        { reason: 'wrong_password', user_id: user.id, failed_login_attempts: 1, locked_until: null },
      ]);
      expect(mockPrisma.user.update).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  test('a wrong password after the lock expires counts as the first failure', async () => {
    const user = {
      ...makeUser(),
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 5,
      locked_until: new Date(Date.now() - 60_000),
    };
    mockPrisma.user.findUnique.mockResolvedValue(user);

    const res = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: 'wrong' });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(mockPrisma.user.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { failed_login_attempts: 1, locked_until: null },
    });
  });

  test('deactivated account -> 403 ACCOUNT_DEACTIVATED', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-2',
      email: 'off@test.com',
      password_hash: bcrypt.hashSync('Password1!', 4),
      active: false,
    });
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'off@test.com', password: 'Password1!' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_DEACTIVATED');
  });

  test('5 failed logins -> 6th attempt is rate limited (429)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: 'locked@test.com', password: 'wrong' });
      expect(res.status).toBe(401);
    }
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'locked@test.com', password: 'wrong' });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
  });
});

test('only one concurrent refresh can rotate the same token', async () => {
  const record = {
    id: 'refresh-1',
    user_id: 'user-1',
    user: makeUser(),
    expires_at: new Date(Date.now() + 60_000),
  };
  // Both requests read the same row before either can consume it.
  let lookups = 0;
  let releaseLookups;
  const bothLookups = new Promise((resolve) => { releaseLookups = resolve; });
  mockPrisma.refreshToken.findUnique.mockImplementation(async () => {
    lookups += 1;
    if (lookups === 2) releaseLookups();
    await bothLookups;
    return record;
  });
  mockPrisma.refreshToken.deleteMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 });

  const responses = await Promise.all([
    request(app).post('/auth/refresh').send({ refresh_token: 'original-token' }),
    request(app).post('/auth/refresh').send({ refresh_token: 'original-token' }),
  ]);

  expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
  const { access_token, refresh_token } = responses.find(({ status }) => status === 200).body;
  expect(jwt.verify(access_token, process.env.JWT_SECRET)).toMatchObject({ user_id: record.user_id });
  expect(refresh_token).toEqual(expect.any(String));
  expect(refresh_token).not.toBe('original-token');
  expect(mockPrisma.refreshToken.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      user_id: record.user_id,
      token_hash: require('node:crypto').createHash('sha256').update(refresh_token).digest('hex'),
    }),
  });
  expect(responses.find(({ status }) => status === 401).body).toEqual({ error: 'Invalid refresh token' });
  expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledTimes(2);
  expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { id: record.id } });
  expect(mockPrisma.refreshToken.create).toHaveBeenCalledTimes(1);
});

describe('Authentication audit events', () => {
  const authorization = `Bearer ${sign(payload)}`;

  beforeEach(() => {
    process.env.SQL_SOURCE_ALLOWED_HOSTS = 'fixture.test';
    mockPrisma.auditLog.create.mockClear();
    mockPrisma.$transaction.mockResolvedValue([]);
  });

  function expectAuditEvent(action, targetId, secrets) {
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    const [{ data }] = mockPrisma.auditLog.create.mock.calls[0];
    expect(data).toMatchObject({
      action,
      actor_id: 'user-1',
      org_id: 'org-1',
      workspace_id: 'ws-1',
      resource_type: 'user',
      resource_id: targetId,
    });
    expect(data.metadata).toBeUndefined();
    for (const secret of secrets) expect(JSON.stringify(data)).not.toContain(secret);
  }

  test('logs the session owner once when a refresh token is revoked', async () => {
    mockPrisma.refreshToken.findUnique.mockResolvedValue({ id: 'refresh-1', user: makeUser() });
    mockPrisma.refreshToken.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await request(app).post('/auth/logout').send({ refresh_token: 'private-refresh-token' }).expect(200);
    }

    expectAuditEvent('auth.logout', 'user-1', ['private-refresh-token']);
  });

  test('logs password change without either password', async () => {
    const currentPassword = 'PreviousPass123';
    const newPassword = 'ReplacementPass123';
    const passwordHash = await bcrypt.hash(currentPassword, 4);
    mockPrisma.user.findUnique.mockResolvedValue({ ...makeUser(), password_hash: passwordHash });

    await request(app).post('/auth/change-password').set('Authorization', authorization)
      .send({ current_password: currentPassword, new_password: newPassword }).expect(200);

    expectAuditEvent('auth.password_change', 'user-1', [currentPassword, newPassword, passwordHash]);
  });

  test('logs the admin and target without the generated password', async () => {
    mockPrisma.$transaction.mockImplementation((callback) => callback(mockPrisma));
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({
      role: { ...ROLE_MANAGER, permissions: ['users:manage'], position: 2, org_id: 'org-1' },
    }));
    mockPrisma.user.findFirst.mockResolvedValue({
      id: 'user-2', role: { ...ROLE_INTERN, permissions: [], position: 1, org_id: 'org-1' },
    });
    mockPrisma.organization.findFirst.mockResolvedValue(null);

    const response = await request(app).post('/admin/users/user-2/reset-password')
      .set('Authorization', authorization).expect(200);

    expectAuditEvent('admin.password_reset', 'user-2', [response.body.temp_password]);
  });
});

describe('Team Assistant Ask', () => {
  const ask = () => request(app).post('/ai/ask')
    .set('Authorization', 'Bearer ' + sign(payload))
    .send({ request_id: 'assistant-test', query: 'What is the policy?', assistant_id: 'assistant-1',
      assistant: { document_ids: ['out-of-scope'] } });

  test('refuses an assistant with no visible indexed documents', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    mockPrisma.teamAssistant.findFirst.mockResolvedValue({ sources: [] });

    await ask().expect(404);
    const { where, select } = mockPrisma.teamAssistant.findFirst.mock.calls.at(-1)[0];
    expect(where).toEqual({ id: 'assistant-1', workspace: { id: 'ws-1', org_id: 'org-1' } });
    expect(select.sources.where.document).toMatchObject({
      department_id: { in: ['dept-1'] }, status: 'Indexed', index_version: { not: null },
    });
    expect(mockPrisma.aiConversation.create).not.toHaveBeenCalled();
  });

  test('uses the stored scope and rejects a response from outside it', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    mockPrisma.teamAssistant.findFirst.mockResolvedValue({
      instructions: 'Use bullet points.', model: 'fallback', sources: [{ document_id: 'doc-1' }],
    });
    const post = jest.spyOn(require('axios'), 'post').mockResolvedValue({
      data: { answer: 'Out of scope.', sources: [], context_document_versions: { 'out-of-scope': 1 } },
    });
    try {
      await ask().expect(502);
      expect(post.mock.calls[0][1].assistant).toEqual({
        instructions: 'Use bullet points.', model: 'fallback', document_ids: ['doc-1'],
      });
      expect(mockPrisma.aiAnswerHistory.create).not.toHaveBeenCalled();
    } finally {
      post.mockRestore();
    }
  });
});
