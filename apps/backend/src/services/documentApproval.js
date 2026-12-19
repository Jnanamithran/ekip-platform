const transitions = Object.freeze({
  submit: { from: 'Draft', to: 'Review' },
  return: { from: 'Review', to: 'Draft' },
  approve: { from: 'Review', to: 'Approved' },
});

function matchesDraftBase(draft, current) {
  return current?.status !== 'Processing' &&
    draft.base_document_id === (current?.id ?? null) &&
    draft.base_index_version === (current?.index_version ?? null) &&
    draft.base_access_version === (current?.access_version ?? null);
}

module.exports = { transitions, matchesDraftBase };
