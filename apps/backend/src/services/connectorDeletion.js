const audit = require('../utils/audit');
const { documentIndexScopeKey, queueDocumentIndexOperation } = require('./documentIndexOperations');

async function deleteConnector(prisma, req, id) {
  const { user } = req;
  const scope = { org_id: user.org_id, workspace_id: user.workspace_id, id };
  const mirrorWhere = {
    source_acl_source_id: id,
    department: { workspace: { id: user.workspace_id, org_id: user.org_id } },
  };
  return prisma.$transaction(async (db) => {
    const removed = await db.connectorSource.deleteMany({
      where: { ...scope, OR: [{ lease_until: null }, { lease_until: { lte: new Date() } }] },
    });
    if (!removed.count) {
      const source = await db.connectorSource.findFirst({ where: scope, select: { id: true } });
      return { status: source ? 409 : 404 };
    }

    const mirrors = await db.document.findMany({
      where: mirrorWhere,
      select: { id: true },
    });
    const revoked = await db.document.updateMany({
      where: mirrorWhere,
      data: {
        source_acl_identities: [],
        source_acl_expires_at: null,
        access_version: { increment: 1 },
      },
    });
    for (const { id: documentId } of mirrors) {
      await queueDocumentIndexOperation(
        db, documentIndexScopeKey(user, documentId), 'Access'
      );
    }
    await audit.write(db, req, 'connector.delete', { type: 'connector', id }, {
      documents_retained: true,
      drive_mirrors: revoked.count,
    });
    return { status: 204 };
  }, { timeout: 20000 });
}

module.exports = { deleteConnector };
