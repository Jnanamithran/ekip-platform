const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { validateAllowedRoleIds, validateDocumentDepartment } = require('../services/documentAuthorization');
const { folderSegments } = require('../services/documentFolders');
const { offline } = require('../services/connectorAdapters');
const { deleteConnector } = require('../services/connectorDeletion');
const { remoteKind, remoteCredentials, remoteScope, sealCredentials } = require('../services/remoteConnectorConfig');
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
        id: true, name: true, kind: true, owner_id: true, enabled: true, next_sync_at: true, last_success: true,
        last_error: true, lease_until: true, interval_secs: true, department_id: true, role_ids: true,
        configuration: true, _count: { select: { files: true } },
      },
    });
    return res.json({
      sources: sources.map(({ owner_id, configuration, ...source }) => ({
        ...source,
        ...(source.kind === 'drive' && {
          folder_id: configuration?.folder_id || null,
          folder_path: configuration?.folder_path || source.name,
        }),
        can_rotate: remoteKind(source.kind) && owner_id === req.user.user_id,
      })),
      offline: offline(),
    });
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
  let credentials;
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
    configuration = {
      folder_id,
      ...(typeof req.body.folder_path === 'string' && req.body.folder_path.trim() && {
        folder_path: req.body.folder_path.trim().slice(0, 500),
      }),
    };
  } else if (remoteKind(kind) && !offline()) {
    configuration = remoteScope(kind, req.body.configuration);
    credentials = remoteCredentials(kind, req.body.credentials);
    if (!configuration || !credentials || req.body.publish_shared_copy !== true) {
      return res.status(400).json({ error: 'Provide the provider scope and read credentials, and approve EKIP access to copies.' });
    }
  } else {
    return res.status(400).json({ error: 'Choose a supported connector. Online sources require online mode.' });
  }
  try {
    if (kind === 'drive') {
      const existing = await prisma.connectorSource.findFirst({
        where: {
          ...scope(req.user),
          kind: 'drive',
          configuration: { path: ['folder_id'], equals: folder_id },
        },
        select: { id: true, name: true },
      });
      if (existing) {
        return res.status(409).json({
          error: `A scheduled sync already exists for this Drive folder ("${existing.name}").`,
          code: 'DUPLICATE_DRIVE_SCHEDULE',
          existing_id: existing.id,
        });
      }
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
    if (credentials) configuration.credential = sealCredentials(kind, scope(req.user), credentials);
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

router.put('/:id/credentials', async (req, res, next) => {
  try {
    const where = { ...scope(req.user), id: req.params.id, owner_id: req.user.user_id };
    const source = await prisma.connectorSource.findFirst({
      where, select: { kind: true, configuration: true },
    });
    if (!source || !remoteKind(source.kind)) return res.status(404).json({ error: 'Connector not found' });
    const credentials = remoteCredentials(source.kind, req.body?.credentials);
    if (!credentials) return res.status(400).json({ error: 'Provide valid replacement read credentials' });
    const changed = await prisma.connectorSource.updateMany({
      where,
      data: { configuration: { ...source.configuration, credential: sealCredentials(source.kind, scope(req.user), credentials) },
        next_sync_at: new Date(), last_error: null },
    });
    if (!changed.count) return res.status(404).json({ error: 'Connector not found' });
    await audit.log(req, 'connector.credentials_rotated', { type: 'connector', id: req.params.id });
    return res.sendStatus(204);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  const { enabled, interval_secs, department_id, role_ids } = req.body || {};
  const data = {};
  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Provide enabled as a boolean' });
    data.enabled = enabled;
    if (enabled) data.next_sync_at = new Date();
  }
  if (interval_secs !== undefined) {
    if (!Number.isInteger(interval_secs) || interval_secs < 60 || interval_secs > 3600) {
      return res.status(400).json({ error: 'Sync interval must be between 60 and 3600 seconds' });
    }
    data.interval_secs = interval_secs;
  }
  if (!Object.keys(data).length && department_id === undefined && role_ids === undefined) {
    return res.status(400).json({ error: 'Provide at least one setting to update' });
  }
  try {
    const existing = await prisma.connectorSource.findFirst({
      where: { ...scope(req.user), id: req.params.id },
      select: { id: true, department_id: true, role_ids: true, enabled: true },
    });
    if (!existing) return res.status(404).json({ error: 'Connector not found' });
    const targetDeptId = department_id ?? existing.department_id;
    if (department_id !== undefined) {
      const department = await validateDocumentDepartment(prisma, req.user, department_id);
      if (department.error) return res.status(department.status).json({ error: department.error });
      data.department_id = department.departmentId;
    }
    if (role_ids !== undefined) {
      const grants = await validateAllowedRoleIds(prisma, role_ids, req.user, targetDeptId);
      if (grants.error) return res.status(400).json({ error: grants.error });
      data.role_ids = grants.roleIds;
    }
    await prisma.connectorSource.update({ where: { id: existing.id }, data });
    await audit.log(req, 'update', { type: 'connector', id: req.params.id }, {
      ...(enabled !== undefined && { enabled }),
      ...(interval_secs !== undefined && { interval_secs }),
      ...(department_id !== undefined && { department_id: data.department_id }),
      ...(role_ids !== undefined && { role_count: data.role_ids.length }),
    });
    return res.json({
      enabled: data.enabled ?? existing.enabled,
      ...(interval_secs !== undefined && { interval_secs }),
      ...(department_id !== undefined && { department_id: data.department_id }),
      ...(role_ids !== undefined && { role_ids: data.role_ids }),
    });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const where = { ...scope(req.user), id: req.params.id };
    const existing = await prisma.connectorSource.findFirst({ where, select: { id: true, kind: true } });
    if (!existing) return res.status(404).json({ error: 'Connector not found' });
    await prisma.$transaction(async (db) => {
      if (existing.kind === 'drive') {
        await db.document.updateMany({
          where: { source_acl_source_id: existing.id, source_acl_expires_at: { not: null } },
          data: { source_acl_expires_at: null, access_version: { increment: 1 } },
        });
      }
      await db.connectorSource.delete({ where: { id: existing.id } });
    });
    await audit.log(req, 'delete', { type: 'connector', id: existing.id });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await deleteConnector(prisma, req, req.params.id);
    if (result.status === 404) return res.status(404).json({ error: 'Connector not found' });
    if (result.status === 409) return res.status(409).json({ error: 'Connector sync is running. Try again after it finishes.' });
    return res.sendStatus(204);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
