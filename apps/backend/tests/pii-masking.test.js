const { maskPersonalPayload, protectDocumentResponses } = require('../src/services/piiMasking');

const protectedEmail = 'employee@example.test';
const protectedPhone = '415-555-0132';
const protectedId = '123-45-6789';

function example() {
  return {
    answer: 'The stipend is $50 [S1]. Contact ' + protectedEmail + '.',
    sources: [{ document_id: 'source-id', filename: 'Contact ' + protectedEmail, excerpt: protectedPhone, source_num: 1 }],
    preview: { pages: [{ page_num: 2, text: 'SSN ' + protectedId }] },
    trace: { prompt: 'The employee is ' + protectedEmail, stages: { raw: [{ text: protectedPhone }] } },
    context_document_versions: { 'source-id': 1 },
  };
}

test('masks recognized values in answers, excerpts, previews and nested traces', () => {
  const result = maskPersonalPayload(example());
  const output = JSON.stringify(result);
  for (const value of [protectedEmail, protectedPhone, protectedId]) expect(output).not.toContain(value);
  expect(result.answer).toContain('The stipend is $50 [S1].');
  expect(result.sources[0]).toMatchObject({ document_id: 'source-id', source_num: 1 });
  expect(result.context_document_versions).toEqual({ 'source-id': 1 });
});

test.each([
  [{ is_owner: false, permissions: ['documents:search'] }, false],
  [{ is_owner: false, permissions: ['documents:search', 'documents:view_pii'] }, true],
  [{ is_owner: true, permissions: [] }, true],
])('applies the current viewer permission before sending a JSON response', (user, visible) => {
  const send = jest.fn();
  const res = { json: send };
  protectDocumentResponses({ user }, res, jest.fn());
  res.json(example());
  expect(JSON.stringify(send.mock.calls[0][0]).includes(protectedEmail)).toBe(visible);
});
