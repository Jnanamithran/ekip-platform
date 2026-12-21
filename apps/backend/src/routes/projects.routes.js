const { Router } = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requireAnyPermission } = require('../middleware/auth.middleware');
const { getAuthorizedDocumentIds } = require('../services/documentAuthorization');
const { availableModels, workspaceScope } = require('../services/modelRegistry');
const { connectorScope } = require('../services/connectorScope');

const db = new PrismaClient();
const router = Router();
const validId = (val) => typeof val === 'string' && /^[\w-]{1,100}$/.test(val);
const validIds = (values) => Array.isArray(values) && values.length <= 30 &&
  values.every(validId) && new Set(values).size === values.length;
const visible = (user) => ({ ...workspaceScope(user), OR: [{ owner_id: user.user_id }, { is_shared: true }] });

router.use(authenticate, requireAnyPermission('documents:search', 'data:query'), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const rows = await db.chatProject.findMany({ where: visible(req.user), orderBy: { created_at: 'asc' }, take: 100,
      select: { id: true, owner_id: true, name: true, description: true, icon: true, is_shared: true,
        default_model_id: true, default_local_model: true, default_assistant_id: true, document_ids: true, connector_ids: true } });
    const projects = rows.map(({ owner_id, document_ids, connector_ids, default_model_id, default_local_model, default_assistant_id, ...project }) => ({
      ...project, own: owner_id === req.user.user_id,
      ...(owner_id === req.user.user_id && {
        document_ids, connector_ids, default_model_id: default_model_id || default_local_model, default_assistant_id,
      }),
    }));
    return res.json({ projects });
  } catch (error) { return next(error); }
});

async function save(req, res, next) {
  const { name, description = '', icon = 'folder', is_shared = false, default_model_id = null,
    default_assistant_id = null, document_ids = [], connector_ids = [] } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 ||
      typeof description !== 'string' || description.length > 500 ||
      !['folder', 'book', 'briefcase', 'star'].includes(icon) || typeof is_shared !== 'boolean' ||
      (default_model_id !== null && (typeof default_model_id !== 'string' || !/^[\w:./-]{1,200}$/.test(default_model_id))) ||
      (default_assistant_id !== null && !validId(default_assistant_id)) ||
      !validIds(document_ids) || !validIds(connector_ids)) {
    return res.status(400).json({ error: 'Provide a project name and valid settings.' });
  }
  const user = req.user;
  try {
    if (document_ids.length && (await getAuthorizedDocumentIds(db, user, document_ids)).size !== document_ids.length) {
      return res.status(403).json({ error: 'Some project documents are unavailable.' });
    }
    if (connector_ids.length && await db.connectorSource.count({
      where: { ...connectorScope(user), id: { in: connector_ids } },
    }) !== connector_ids.length) return res.status(403).json({ error: 'Some project connectors are unavailable.' });
    if (default_model_id && !(await availableModels(db, user)).some(({ id }) => id === default_model_id)) {
      return res.status(403).json({ error: 'The project model is unavailable.' });
    }
    if (default_assistant_id && !await db.teamAssistant.findFirst({
      where: { ...workspaceScope(user), id: default_assistant_id }, select: { id: true },
    })) return res.status(403).json({ error: 'The project assistant is unavailable.' });
    const localDefault = default_model_id?.startsWith('local:') ? default_model_id : null;
    const data = { name: name.trim(), description: description.trim(), icon, is_shared,
      default_model_id: localDefault ? null : default_model_id, default_local_model: localDefault,
      default_assistant_id, document_ids, connector_ids };
    if (req.params.id) {
      const changed = await db.chatProject.updateMany({
        where: { ...workspaceScope(user), id: req.params.id, owner_id: user.user_id }, data,
      });
      return changed.count ? res.json({ id: req.params.id }) : res.sendStatus(404);
    }
    const created = await db.chatProject.create({ data: { ...data, workspace_id: user.workspace_id, owner_id: user.user_id } });
    return res.status(201).json({ id: created.id });
  } catch (error) { return next(error); }
}
router.post('/', save);
router.put('/:id', save);

router.delete('/:id', async (req, res, next) => {
  try {
    const changed = await db.chatProject.deleteMany({
      where: { ...workspaceScope(req.user), id: req.params.id, owner_id: req.user.user_id },
    });
    return res.sendStatus(changed.count ? 204 : 404);
  } catch (error) { return next(error); }
});

router.patch('/conversations/:id', async (req, res, next) => {
  const { project_id, pinned } = req.body || {};
  if ((project_id !== undefined && project_id !== null && !validId(project_id)) ||
      (pinned !== undefined && typeof pinned !== 'boolean') || (pinned === undefined && project_id === undefined)) {
    return res.status(400).json({ error: 'Provide a project or pin setting.' });
  }
  try {
    const user = req.user;
    const changed = await db.$transaction(async (tx) => {
      if (project_id && !await tx.chatProject.findFirst({ where: { id: project_id, ...visible(user) }, select: { id: true } })) {
        return { count: 0 };
      }
      return tx.aiConversation.updateMany({
        where: { id: req.params.id, user_id: user.user_id, org_id: user.org_id, workspace_id: user.workspace_id },
        data: { ...(project_id !== undefined && { project_id }), ...(pinned !== undefined && { pinned }) },
      });
    });
    return changed.count ? res.json({ project_id, pinned }) : res.sendStatus(404);
  } catch (error) { return next(error); }
});

module.exports = router;
