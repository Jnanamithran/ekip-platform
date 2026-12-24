const { buildConversationRecap } = require('../src/services/conversationRecap');

test('synthesizes all pages and carries earlier context into the final window', async () => {
  const entries = Array.from({ length: 103 }, (_, index) => ({
    id: String(index), question: `Question ${index} about the rollout`, answer: '', has_answer: false,
  }));
  const db = { aiAnswerHistory: { findMany: jest.fn().mockResolvedValueOnce(entries.slice(0, 100))
    .mockResolvedValueOnce(entries.slice(100)) } };
  const summarize = jest.fn(async ({ final }) => final ? 'We planned the rollout.' : 'Earlier rollout discussion');
  const result = await buildConversationRecap(db, { user_id: 'user', workspace_id: 'workspace', org_id: 'org' },
    'chat', jest.fn(), summarize, { mask: false });

  expect(db.aiAnswerHistory.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: { id: '99' }, skip: 1 }));
  expect(summarize.mock.calls.flatMap(([{ messages }]) => messages.map(({ text }) => text)))
    .toEqual(entries.map(({ question }) => question));
  expect(summarize).toHaveBeenLastCalledWith(expect.objectContaining({ final: true, previous: 'Earlier rollout discussion' }));
  expect(result.answer).toBe('We planned the rollout.');
});

test('omits SQL results from recaps while preserving unrelated document turns', async () => {
  const entries = [
    {
      id: 'document-turn',
      question: 'What is the deployment plan?',
      answer: 'Deploy in two stages. [S1]',
      has_answer: true,
      model: 'text',
      sql: null,
      sources: [{ document_id: 'policy' }],
      context_document_versions: { policy: 1 },
    },
    {
      id: 'sql-turn',
      question: 'How many orders?',
      answer: 'The result includes restricted customer records.',
      has_answer: true,
      model: '',
      sql: 'SELECT * FROM orders',
      sql_result: {
        authorization: { source_id: 'orders', fingerprint: 'fingerprint' },
        rows: [{ customer: 'restricted' }],
      },
      sources: [],
    },
  ];
  const db = { aiAnswerHistory: { findMany: jest.fn().mockResolvedValue(entries) } };
  const summarize = jest.fn(async () => 'The deployment uses two stages.');
  const result = await buildConversationRecap(
    db,
    { user_id: 'user', workspace_id: 'workspace', org_id: 'org' },
    'chat',
    jest.fn().mockResolvedValue([{ id: 'policy', access_version: 1 }]),
    summarize,
    { mask: false },
  );
  const text = summarize.mock.calls.flatMap(([{ messages }]) => messages.map(({ text: message }) => message));

  expect(text).toEqual(['What is the deployment plan?', 'Deploy in two stages.']);
  expect(text.join(' ')).not.toContain('restricted');
  expect(result.contextVersions).toEqual({ policy: 1 });
});
