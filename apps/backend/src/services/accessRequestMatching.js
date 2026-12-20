const ignored = new Set([
  'about', 'according', 'answer', 'are', 'can', 'content', 'current', 'did', 'document', 'documents',
  'does', 'files', 'for', 'from', 'give', 'has', 'have', 'how', 'information', 'latest', 'many', 'me',
  'much', 'our', 'please', 'said', 'show', 'some', 'the', 'their', 'this', 'under', 'using', 'version',
  'was', 'were', 'what', 'when', 'where', 'which', 'who', 'with', 'would', 'your',
]);

function topicTerms(text) {
  return [...new Set((text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [])
    .filter((term) => term.length >= 3 && !ignored.has(term) && !/^v?\d+$/.test(term)))];
}

function relevantTitle(candidate, queryTerms) {
  const title = topicTerms(candidate.filename.replace(/\.[^.]+$/, ''));
  if (!title.length) return 0;
  const matched = title.filter((term) => queryTerms.has(term)).length;
  return matched >= Math.min(2, title.length) && matched / title.length >= 0.5 ? matched / title.length : 0;
}

module.exports = { topicTerms, relevantTitle };
