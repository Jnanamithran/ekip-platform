const { hasEffectivePermission } = require('../middleware/auth.middleware');
const { getAuthorizedDocumentAccess } = require('./documentAuthorization');

async function filterAnswerHistory(prisma, user, entries) {
  const candidates = entries.filter(({ sources }) => Array.isArray(sources));
  const documentIds = candidates.flatMap(({ sources, context_document_versions: context }) => [
    ...sources.map((source) => source?.document_id),
    ...Object.keys(context || {}),
  ]);
  const documents = documentIds.length && hasEffectivePermission(user, 'documents:search')
    ? await getAuthorizedDocumentAccess(prisma, user, documentIds, { includeEdition: true })
    : [];
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  const visibleEntries = candidates.filter(({ sources, context_document_versions: context }) =>
    Object.entries(context || {}).every(([id, version]) => byId.get(id)?.access_version === version) &&
    sources.every((source) => typeof source?.document_id === 'string' && byId.has(source.document_id))
  );
  return { visibleEntries, documentsById: byId };
}

module.exports = { filterAnswerHistory };
