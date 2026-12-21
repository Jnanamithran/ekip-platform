const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere, getAuthorizedDocumentAccess } = require('../services/documentAuthorization');
const { canViewPersonalData, maskPersonalText } = require('../services/piiMasking');

const db = new PrismaClient();

async function citation(req, res, next) {
  try {
    const where = documentAccessWhere(req.user);
    const document = await db.document.findFirst({
      where: { ...where, id: req.params.id },
      select: { filename: true, version_number: true, access_version: true, department: { select: { name: true } },
        versions: { orderBy: { number: 'desc' }, take: 1,
          select: { number: true, supersedes: { select: { number: true, document_id: true } } } } },
    });
    if (!document) return res.status(404).json({ error: 'Source is unavailable.', code: 'ACCESS_DENY' });
    const answerId = req.query.answer;
    if (answerId !== undefined) {
      if (typeof answerId !== 'string' || !/^[\w-]{1,100}$/.test(answerId)) return res.sendStatus(400);
      const { user_id, workspace_id, org_id } = req.user;
      const answer = await db.aiAnswerHistory.findFirst({
        where: { id: answerId, OR: [
          { user_id, workspace_id, org_id },
          { user_id, workspace_id: null, org_id: null },
          { conversation: { shares: { some: { viewer_user_id: user_id, workspace_id, org_id } } } },
        ] },
        select: { sources: true, context_document_versions: true },
      });
      const revision = answer?.context_document_versions?.[req.params.id];
      const cited = Array.isArray(answer?.sources) && answer.sources.some((source) => source?.document_id === req.params.id);
      if (!cited || (revision !== undefined && revision !== document.access_version)) {
        return res.status(403).json({ error: 'Your access to this cited passage changed.', code: 'ACCESS_DENY' });
      }
    }
    const prior = document.versions[0]?.supersedes;
    const visiblePrior = prior && await db.document.findFirst({ where: { ...where, id: prior.document_id }, select: { id: true } });
    return res.set('Cache-Control', 'no-store').json({
      filename: document.filename,
      department: document.department.name,
      edition: document.version_number,
      ...(visiblePrior && { supersedes: prior.number }),
      mayViewPersonalData: canViewPersonalData(req.user),
    });
  } catch (error) { return next(error); }
}

async function copy(req, res, next) {
  try {
    const user = req.user;
    const entry = await db.aiAnswerHistory.findFirst({
      where: { id: req.params.historyId, user_id: user.user_id, sql: null,
        OR: [{ workspace_id: user.workspace_id, org_id: user.org_id }, { workspace_id: null, org_id: null }] },
      select: { answer: true, sources: true, context_document_versions: true },
    });
    if (!entry || !Array.isArray(entry.sources)) return res.sendStatus(404);
    const revisions = entry.context_document_versions || {};
    const ids = new Set([...Object.keys(revisions), ...entry.sources.map((source) => source?.document_id)]);
    const access = await getAuthorizedDocumentAccess(db, user, [...ids]);
    if (access.length !== ids.size || access.some((doc) =>
      Object.hasOwn(revisions, doc.id) && revisions[doc.id] !== doc.access_version)) {
      return res.status(403).json({ error: 'Source access changed.', code: 'ACCESS_DENY' });
    }
    return res.set('Cache-Control', 'no-store').json({
      answer: canViewPersonalData(user) ? entry.answer : maskPersonalText(entry.answer),
    });
  } catch (error) { return next(error); }
}

module.exports = { citation, copy };
