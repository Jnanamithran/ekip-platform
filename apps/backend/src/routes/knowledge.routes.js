const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission, requireAnyPermission } = require('../middleware/auth.middleware');
const { documentAccessWhere, getAuthorizedDocumentAccess } = require('../services/documentAuthorization');
const { protectDocumentResponses } = require('../services/piiMasking');
const audit = require('../utils/audit');

const prisma = new PrismaClient();
const router = express.Router();
const reviewFields = { verified_at: true, review_by: true, verified_by: true };
const documentFields = { ...reviewFields, verified_version: true, version_number: true };

function reviewState(item, now = new Date()) {
  if (!item.verified_at) return { status: 'unverified' };
  const expired = item.review_by <= now ||
    (item.version_number != null && item.verified_version !== item.version_number);
  return {
    status: expired ? 'expired' : 'verified',
    verified_at: item.verified_at,
    review_by: item.review_by,
  };
}

function reviewDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const end = new Date(value + 'T23:59:59.999Z');
  if (!Number.isFinite(end.valueOf()) || end.toISOString().slice(0, 10) !== value || end <= new Date()) return null;
  return end;
}

router.use(authenticate, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const dayMs = 86400000;
const staleDays = 180;
const conflictDays = 90;

async function recentConflicts(user, access, since) {
  const entries = await prisma.aiAnswerHistory.findMany({
    where: {
      org_id: user.org_id, workspace_id: user.workspace_id,
      conflict: true, created_at: { gte: since },
    },
    orderBy: { created_at: 'desc' },
    take: 100,
    select: { id: true, sources: true, created_at: true },
  });
  const ids = [...new Set(entries.flatMap(({ sources }) =>
    Array.isArray(sources) ? sources.map((source) => source?.document_id).filter((id) => typeof id === 'string') : []
  ))];
  if (!ids.length) return [];
  const documents = await prisma.document.findMany({
    where: { ...access, id: { in: ids } },
    select: { id: true, filename: true, file_type: true, version_number: true, uploader: { select: { email: true } } },
  });
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  const conflicts = entries.flatMap(({ id, sources, created_at }) => {
    if (!Array.isArray(sources) || sources.length < 2 || sources.some((source) =>
      !source || !byId.has(source.document_id) || source.version_number !== byId.get(source.document_id).version_number
    )) return [];
    return [{
      id, created_at,
      sources: sources.slice(0, 5).map((source) => {
        const doc = byId.get(source.document_id);
        return {
          id: doc.id, filename: doc.filename, file_type: doc.file_type, edition: doc.version_number,
          owner: doc.uploader.email, page: source.page, excerpt: String(source.excerpt || '').slice(0, 320),
        };
      }),
    }];
  });
  return conflicts.slice(0, 20);
}

router.get('/health', requireAnyPermission('knowledge_gaps:view', 'workspace:manage'), protectDocumentResponses, async (req, res, next) => {
  try {
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const access = documentAccessWhere(req.user);
    const now = new Date();
    const [docs, conflicts] = await Promise.all([
      prisma.document.findMany({
        where: { ...access, ...(after && { id: { gt: after } }) },
        orderBy: { id: 'asc' },
        take: 31,
        select: {
          ...documentFields,
          id: true, filename: true, file_type: true, created_at: true, status: true, content_sha256: true,
          versions: { orderBy: { number: 'desc' }, take: 1, select: { published_at: true } },
          uploader: { select: { email: true } },
        },
      }),
      hasSearch(req.user) ? recentConflicts(req.user, access, new Date(now - conflictDays * dayMs)) : [],
    ]);
    const documents = docs.slice(0, 30);
    const hashes = [...new Set(documents.map((doc) => doc.content_sha256).filter(Boolean))];
    const groups = hashes.length ? await prisma.document.groupBy({
      by: ['content_sha256'],
      where: { ...access, status: 'Indexed', content_sha256: { in: hashes } },
      _count: { _all: true },
    }) : [];
    const copies = new Map(groups.map((group) => [group.content_sha256, group._count._all]));
    return res.json({
      documents: documents.map((doc) => {
        const published = doc.versions[0]?.published_at || doc.created_at;
        const copyCount = copies.get(doc.content_sha256) || 0;
        return {
          id: doc.id, filename: doc.filename, file_type: doc.file_type, edition: doc.version_number,
          owner: doc.uploader.email, review: reviewState(doc, now), status: doc.status,
          published_at: published,
          stale: doc.status === 'Indexed' && now - published >= staleDays * dayMs,
          duplicate_copies: doc.status === 'Indexed' && copyCount > 1 ? copyCount : null,
        };
      }),
      conflicts,
      stale_days: staleDays,
      conflict_days: conflictDays,
      next_cursor: docs.length > 30 ? docs[29].id : null,
    });
  } catch (error) {
    return next(error);
  }
});

function hasSearch(user) {
  return user.is_owner || user.permissions.includes('documents:search');
}

router.use(requirePermission('documents:search'));

async function currentDocument(req) {
  return prisma.document.findFirst({
    where: { ...documentAccessWhere(req.user), id: req.params.id },
    select: { ...documentFields, id: true, uploaded_by: true, status: true },
  });
}

function canReviewDocument(user, document) {
  return document.status === 'Indexed' && (user.is_owner || user.user_id === document.uploaded_by);
}

router.get('/documents/:id/verification', async (req, res, next) => {
  try {
    const document = await currentDocument(req);
    if (!document) return res.status(404).json({ error: 'Document not found' });
    return res.json({
      ...reviewState(document), edition: document.version_number, can_verify: canReviewDocument(req.user, document),
    });
  } catch (error) {
    return next(error);
  }
});

router.put('/documents/:id/verification', async (req, res, next) => {
  const review_by = reviewDate(req.body?.review_by);
  if (!review_by) return res.status(400).json({ error: 'Choose a valid review date on or after today' });
  try {
    const document = await currentDocument(req);
    if (!document || !canReviewDocument(req.user, document)) {
      return res.status(404).json({ error: 'Verifiable document not found' });
    }
    if (req.body?.edition !== document.version_number) {
      return res.status(409).json({ error: 'Document edition changed. Refresh before verifying it.' });
    }
    const review = { verified_at: new Date(), verified_by: req.user.user_id, review_by,
      verified_version: document.version_number };
    const changed = await prisma.document.updateMany({
      where: { ...documentAccessWhere(req.user, { includeApprovedRequests: false }), id: document.id,
        version_number: document.version_number, status: 'Indexed', uploaded_by: document.uploaded_by },
      data: review,
    });
    if (!changed.count) return res.status(409).json({ error: 'Document changed. Refresh before verifying it.' });
    await audit.log(req, 'verify', { type: 'document', id: document.id }, {
      edition: document.version_number, review_by: review_by.toISOString(),
    });
    return res.json({ ...reviewState(review), edition: document.version_number, can_verify: true });
  } catch (error) {
    return next(error);
  }
});

router.put('/answers/:id/verification', async (req, res, next) => {
  const review_by = reviewDate(req.body?.review_by);
  if (!review_by) return res.status(400).json({ error: 'Choose a valid review date on or after today' });
  const { user_id, org_id, workspace_id } = req.user;
  const where = { id: req.params.id, user_id, org_id, workspace_id, sql: null, has_answer: true };
  try {
    const entry = await prisma.aiAnswerHistory.findFirst({ where, select: { id: true, sources: true } });
    if (!entry || !Array.isArray(entry.sources) || !entry.sources.length) {
      return res.status(404).json({ error: 'Cited answer not found' });
    }
    const ids = entry.sources.map((source) => source?.document_id);
    const allowed = await getAuthorizedDocumentAccess(prisma, req.user, ids, { includeEdition: true });
    const editions = new Map(allowed.map((doc) => [doc.id, doc.version_number]));
    if (entry.sources.some((source) => !editions.has(source?.document_id) ||
      (source.version_number && source.version_number !== editions.get(source.document_id)))) {
      return res.status(409).json({ error: 'A cited document has changed or can no longer be accessed' });
    }
    const review = { verified_at: new Date(), verified_by: user_id, review_by };
    const changed = await prisma.aiAnswerHistory.updateMany({ where, data: review });
    if (!changed.count) return res.status(404).json({ error: 'Cited answer not found' });
    await audit.log(req, 'verify', { type: 'answer', id: entry.id }, { review_by: review_by.toISOString() });
    return res.json({ ...reviewState(review), can_verify: true });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
