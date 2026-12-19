const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission, requireAnyPermission } = require('../middleware/auth.middleware');
const { documentAccessWhere, getAuthorizedDocumentAccess } = require('../services/documentAuthorization');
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

router.get('/health', requireAnyPermission('knowledge_gaps:view', 'workspace:manage'), async (req, res, next) => {
  try {
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const docs = await prisma.document.findMany({
      where: { ...documentAccessWhere(req.user), ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' },
      take: 31,
      select: {
        ...documentFields,
        id: true, filename: true, created_at: true, status: true,
        uploader: { select: { email: true } },
      },
    });
    return res.json({
      documents: docs.slice(0, 30).map((doc) => ({
        id: doc.id, filename: doc.filename, edition: doc.version_number,
        owner: doc.uploader.email, review: reviewState(doc),
        status: doc.status, created_at: doc.created_at,
      })),
      next_cursor: docs.length > 30 ? docs[29].id : null,
    });
  } catch (error) {
    return next(error);
  }
});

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
      where: { ...documentAccessWhere(req.user), id: document.id,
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
    return res.json({ ...reviewState(review), edition: document.version_number, can_verify: true });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
