const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { validateAllowedRoleIds, validateDocumentDepartment } = require('../services/documentAuthorization');
const { folderSegments } = require('../services/documentFolders');
const { offline } = require('../services/connectorAdapters');
const audit = require('../utils/audit');

const prisma = new PrismaClient();
const router = express.Router();
const scope = (user) => ({ org_id: user.org_id, workspace_id: user.workspace_id });

router.use(authenticate, requirePermission('workspace:manage'), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const sources = await prisma.connectorSource.findMany({
      where: scope(req.user), orderBy: { id: 'asc' }, take: 100,
      select: {
        id: true, name: true, kind: true, enabled: true, next_sync_at: true, last_success: true,
        last_error: true, lease_until: true, interval_secs: true, _count: { select: { files: true } },
      },
    });
    return res.json({ sources, offline: offline() });
  } catch (error) {
    return next(error);
  }
});

router.post('/', requirePermission('documents:upload'), requirePermission('documents:delete'), async (req, res, next) => {
  const { kind, name, directory = '', repository, ref, folder_id, interval_secs = 300, department_id, role_ids } =
    req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
      !Number.isInteger(interval_secs) || interval_secs < 60 || interval_secs > 3600) {
    return res.status(400).json({ error: 'Provide a source name and a sync interval between 60 and 3600 seconds' });
  }
  let configuration;
  if (kind === 'folder' && typeof directory === 'string' && folderSegments(directory)) {
    configuration = { directory };
  } else if (kind === 'github' && !offline() &&
             typeof repository === 'string' && /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository) &&
             (ref === undefined || (typeof ref === 'string' && /^[A-Za-z0-9_./-]{1,120}$/.test(ref)))) {
    configuration = { repository, ...(ref && { ref }) };
  } else if (kind === 'drive' && !offline() && typeof folder_id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(folder_id)) {
    if (!req.user.is_owner && !req.user.permissions.includes('drive:import')) {
      return res.status(403).json({ error: 'Drive import permission is required' });
    }
    configuration = { folder_id };
  } else {
    return res.status(400).json({ error: 'Choose a mounted folder, public GitHub repository or an online Drive folder' });
  }
  try {
    if (kind === 'drive') {
      const identity = await prisma.integrationToken.findUnique({
        where: { user_id_provider: { user_id: req.user.user_id, provider: 'google' } },
        select: { drive_permission_id: true, drive_org_id: true, drive_workspace_id: true },
      });
      if (!identity?.drive_permission_id || identity.drive_org_id !== req.user.org_id ||
          identity.drive_workspace_id !== req.user.workspace_id) {
        return res.status(409).json({ error: 'Verify the connected Drive identity before scheduling sync' });
      }
    }
    const department = await validateDocumentDepartment(prisma, req.user, department_id);
    if (department.error) return res.status(department.status).json({ error: department.error });
    const grants = await validateAllowedRoleIds(prisma, role_ids, req.user, department.departmentId);
    if (grants.error) return res.status(400).json({ error: grants.error });
    const source = await prisma.connectorSource.create({
      data: { ...scope(req.user), owner_id: req.user.user_id, name: name.trim(), kind, configuration,
        interval_secs, department_id: department.departmentId, role_ids: grants.roleIds },
      select: { id: true, name: true, kind: true },
    });
    await audit.log(req, 'create', { type: 'connector', id: source.id });
    return res.status(201).json(source);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Provide enabled as a boolean' });
  try {
    const changed = await prisma.connectorSource.updateMany({
      where: { ...scope(req.user), id: req.params.id },
      data: { enabled: req.body.enabled, ...(req.body.enabled && { next_sync_at: new Date() }) },
    });
    if (!changed.count) return res.status(404).json({ error: 'Connector not found' });
    await audit.log(req, 'update', { type: 'connector', id: req.params.id }, { enabled: req.body.enabled });
    return res.json({ enabled: req.body.enabled });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
