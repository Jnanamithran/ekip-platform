const { logInternalError } = require('../utils/logging');
const { PrismaClient } = require('@prisma/client');
const audit = require('../utils/audit');
const { documentAccessWhere } = require('../services/documentAuthorization');

const prisma = new PrismaClient();

async function list(req, res) {
  try {
    const document = await prisma.document.findFirst({
      where: { id: req.params.id, ...documentAccessWhere(req.user) },
      select: {
        version_number: true,
        versions: {
          orderBy: { number: 'desc' },
          select: {
            id: true, number: true, published_at: true,
            supersedes: { select: { document_id: true, number: true } },
          },
        },
      },
    });
    if (!document) return res.status(404).json({ error: 'Document not found' });
    const targetIds = [...new Set(document.versions.flatMap(({ supersedes }) =>
      supersedes ? [supersedes.document_id] : []
    ))];
    const targets = targetIds.length ? await prisma.document.findMany({
      where: { id: { in: targetIds }, ...documentAccessWhere(req.user) },
      select: { id: true, filename: true },
    }) : [];
    const filenames = new Map(targets.map(({ id, filename }) => [id, filename]));
    return res.set('Cache-Control', 'no-store').json({
      version_number: document.version_number,
      versions: document.versions.map(({ supersedes, ...edition }) => ({
        ...edition,
        supersedes: supersedes && filenames.has(supersedes.document_id)
          ? { ...supersedes, filename: filenames.get(supersedes.document_id) } : null,
      })),
    });
  } catch (error) {
    logInternalError('[document-versions] list failed', error);
    return res.status(500).json({ error: 'Could not load document versions' });
  }
}

async function setSupersedes(req, res) {
  const { id } = req.params;
  const targetId = req.body?.supersedes_document_id;
  if (targetId !== null && (typeof targetId !== 'string' || !targetId.trim() || targetId === id)) {
    return res.status(400).json({ error: 'Choose another document to supersede' });
  }

  try {
    const result = await prisma.$transaction(async (db) => {
      const lock = `document-supersession/${req.user.workspace_id}`;
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
      const documents = await db.document.findMany({
        where: {
          id: { in: targetId ? [id, targetId] : [id] },
          ...documentAccessWhere(req.user, { includeApprovedRequests: false }),
        },
        select: {
          id: true, status: true, access_version: true,
          versions: {
            orderBy: { number: 'desc' }, take: 1,
            select: { id: true, supersedes_id: true, supersedes: { select: { document_id: true } } },
          },
        },
        orderBy: { id: 'asc' },
      });
      if (documents.length !== (targetId ? 2 : 1)) return 404;
      if (documents.some(({ status, versions }) => status !== 'Indexed' || !versions.length)) return 409;
      const current = documents.find((document) => document.id === id).versions[0];
      const target = documents.find((document) => document.id === targetId)?.versions[0];
      if (current.supersedes_id === (target?.id ?? null)) return 200;
      if (target) {
        const [row] = await db.$queryRaw`
          WITH RECURSIVE chain AS (
            SELECT "id", "document_id", "supersedes_id" FROM "DocumentVersion" WHERE "id" = ${target.id}
            UNION
            SELECT v."id", v."document_id", v."supersedes_id" FROM "DocumentVersion" v
            JOIN chain ON chain."supersedes_id" = v."id"
          )
          SELECT EXISTS(SELECT 1 FROM chain WHERE "document_id" = ${id}) AS cycle
        `;
        if (row.cycle) return 409;
      }
      for (const document of documents) {
        const changed = await db.document.updateMany({
          where: { id: document.id, status: 'Indexed', access_version: document.access_version },
          data: { access_version: { increment: 1 } },
        });
        if (!changed.count) throw Object.assign(new Error('Document changed'), { status: 409 });
      }
      const oldTarget = current.supersedes?.document_id;
      if (oldTarget && oldTarget !== targetId) {
        await db.document.updateMany({
          where: { id: oldTarget }, data: { access_version: { increment: 1 } },
        });
      }
      await db.documentVersion.update({
        where: { id: current.id }, data: { supersedes_id: target?.id ?? null },
      });
      return 200;
    });
    if (result === 404) return res.status(404).json({ error: 'Document not found' });
    if (result === 409) return res.status(409).json({ error: 'Both documents must be indexed and the relationship must be acyclic' });
    await audit.log(req, 'document.supersession.update', { type: 'document', id });
    return res.json({ updated: true });
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ error: 'Document changed. Retry the request.' });
    logInternalError('[document-versions] supersession update failed', error);
    return res.status(500).json({ error: 'Could not update supersession' });
  }
}

module.exports = { list, setSupersedes };
