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
