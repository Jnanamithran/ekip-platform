const { transitions, matchesDraftBase } = require('../src/services/documentApproval');

test('requires submission before approval and supports returning a review to draft', () => {
  expect(transitions.submit).toEqual({ from: 'Draft', to: 'Review' });
  expect(transitions.return).toEqual({ from: 'Review', to: 'Draft' });
  expect(transitions.approve).toEqual({ from: 'Review', to: 'Approved' });
});

test('permits first approval only while the destination has no existing edition', () => {
  const draft = { base_document_id: null, base_index_version: null, base_access_version: null };
  expect(matchesDraftBase(draft, null)).toBe(true);
  expect(matchesDraftBase(draft, { id: 'new', index_version: 'first', access_version: 1, status: 'Indexed' })).toBe(false);
});

test('pins approvals for revised documents to the edition and grant revision that were reviewed', () => {
  const draft = { base_document_id: 'doc', base_index_version: 'original', base_access_version: 1 };
  const original = { id: 'doc', index_version: 'original', access_version: 1, status: 'Indexed' };
  expect(matchesDraftBase(draft, original)).toBe(true);
  expect(matchesDraftBase(draft, { ...original, index_version: 'replacement' })).toBe(false);
  expect(matchesDraftBase(draft, { ...original, access_version: 2 })).toBe(false);
  expect(matchesDraftBase(draft, { ...original, status: 'Processing' })).toBe(false);
  expect(matchesDraftBase(draft, null)).toBe(false);
});
