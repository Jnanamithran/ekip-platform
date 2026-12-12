const { logInternalError } = require('../utils/logging');
const { randomUUID } = require('node:crypto');

function documentIndexScopeKey(user, id) {
  return { org_id: user.org_id, workspace_id: user.workspace_id, document_id: id };
}

function aclRevisionConditions(revision) {
  return [
    { is_empty: { key: 'acl_revision' } },
    { key: 'acl_revision', range: { lte: revision } },
  ];
}

function queueDocumentIndexOperation(db, scope, kind, storageKeys = []) {
  const data = { kind, storage_keys: storageKeys, revision: randomUUID(), available_at: new Date() };
  return db.documentIndexOperation.upsert({
    where: { org_id_workspace_id_document_id: scope },
    create: { ...scope, ...data },
    update: data,
  });
}

async function runDocumentIndexOperation(prisma, apply, scope) {
  const job = scope
    ? await prisma.documentIndexOperation.findUnique({ where: { org_id_workspace_id_document_id: scope } })
    : await prisma.documentIndexOperation.findFirst({
      where: { available_at: { lte: new Date() } },
      orderBy: [{ available_at: 'asc' }, { document_id: 'asc' }],
    });
  if (!job) return true;
  if (job.available_at > new Date()) return false;

  const { org_id, workspace_id, document_id, revision } = job;
  const where = { org_id, workspace_id, document_id, revision };
  return prisma.$transaction(async (db) => {
    // Hold this operation row through Qdrant writes so a newer change cannot publish first.
    const claimed = await db.documentIndexOperation.updateMany({
      where: { ...where, available_at: { lte: new Date() } },
      data: { revision },
    });
    if (!claimed.count) return false;
    try {
      await apply(db, job);
    } catch (error) {
      logInternalError('[document-index] propagation will retry', error);
      await db.documentIndexOperation.updateMany({
        where, data: { available_at: new Date(Date.now() + 10000) },
      });
      return false;
    }
    await db.documentIndexOperation.deleteMany({ where });
    return true;
  }, { timeout: 20000 });
}

module.exports = {
  documentIndexScopeKey, aclRevisionConditions, queueDocumentIndexOperation, runDocumentIndexOperation,
};
