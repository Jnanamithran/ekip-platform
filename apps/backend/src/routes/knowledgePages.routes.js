const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { uploadLimiter } = require('../middleware/rateLimiter');
const { ingestDocument } = require('../controllers/ai.controller');
const { documentAccessWhere, effectiveDocumentRoles, validateAllowedRoleIds, validateDocumentDepartment } =
  require('../services/documentAuthorization');

const router = express.Router();
const prisma = new PrismaClient();
const scopeFor = ({ user_id, workspace_id, org_id }) => ({ user_id, workspace_id, org_id });
const maxBody = 64000;

router.use(authenticate, requirePermission('documents:upload'), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const pages = await prisma.knowledgePage.findMany({
      where: { ...scopeFor(req.user), ...(after && { id: { gt: after } }) },
      select: { id: true, title: true, updated_at: true },
      orderBy: { id: 'asc' }, take: 51,
    });
    return res.json({ pages: pages.slice(0, 50), next_cursor: pages.length > 50 ? pages[49].id : null });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const page = await prisma.knowledgePage.findFirst({
      where: { ...scopeFor(req.user), id: req.params.id },
    });
    if (!page) return res.status(404).json({ error: 'Page not found' });
    return res.json(page);
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const body = req.body?.body;
  if (!title || title.length > 100 || /[<>:"/\\|?*\x00-\x1f]/.test(title) ||
      typeof body !== 'string' || Buffer.byteLength(body) > maxBody) {
    return res.status(400).json({ error: 'Enter a valid page title and up to 64 KB of content' });
  }
  try {
    const department = await validateDocumentDepartment(prisma, req.user, req.body.department_id);
    if (department.error) return res.status(department.status).json({ error: department.error });
    const grants = await validateAllowedRoleIds(prisma, req.body.role_ids, req.user, department.departmentId);
    if (grants.error) return res.status(400).json({ error: grants.error });
    const page = await prisma.knowledgePage.create({
      data: { ...scopeFor(req.user), department_id: department.departmentId, role_ids: grants.roleIds, title, body },
    });
    return res.status(201).json(page);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  const { revision, body } = req.body || {};
  if (!Number.isInteger(revision) || revision < 1 || typeof body !== 'string' || Buffer.byteLength(body) > maxBody) {
    return res.status(400).json({ error: 'Save a valid page revision with up to 64 KB of content' });
  }
  try {
    const where = { ...scopeFor(req.user), id: req.params.id };
    const page = await prisma.$transaction(async (db) => {
      const changed = await db.knowledgePage.updateMany({
        where: { ...where, revision }, data: { body, revision: { increment: 1 } },
      });
      return changed.count ? db.knowledgePage.findFirst({ where }) : null;
    });
    if (!page) return res.status(409).json({ error: 'This page changed. Reload before saving.' });
    return res.json(page);
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/publish', uploadLimiter, async (req, res, next) => {
  try {
    const page = await prisma.knowledgePage.findFirst({ where: { ...scopeFor(req.user), id: req.params.id } });
    if (!page) return res.status(404).json({ error: 'Page not found' });
    if (page.revision !== req.body?.revision) return res.status(409).json({ error: 'Save or reload the page first' });
    if (!page.body.trim()) return res.status(400).json({ error: 'Enter page content before publishing' });
    const document = page.document_id && await prisma.document.findFirst({
      where: { ...documentAccessWhere(req.user), id: page.document_id },
      include: { allowed_roles: true, folder: { include: { allowed_roles: true } } },
    });
    if (page.document_id && !document) {
      return res.status(409).json({ error: 'Page document can no longer be edited' });
    }
    const queued = await ingestDocument({
      user: req.user, auditRequest: req, buffer: Buffer.from(page.body, 'utf8'),
      filename: document?.filename || page.title + ' (' + page.id.replaceAll('-', '').slice(0, 10) + ').txt',
      departmentId: document?.department_id || page.department_id,
      folderPath: document?.folder?.relative_path,
      allowedRoleIds: document ? effectiveDocumentRoles(document) : page.role_ids,
      existingDocumentId: document?.id, createOnly: !document, canvasPage: page,
    });
    return res.status(queued.status).json(queued.body);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
