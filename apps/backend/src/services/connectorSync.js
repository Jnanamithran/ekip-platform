const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { principalSelect, principalFromUser } = require('./userPrincipal');
const { adapters, offline } = require('./connectorAdapters');
const { remoteKind } = require('./remoteConnectorConfig');
const { ingestDocument, removeConnectorDocument } = require('../controllers/ai.controller');
const { queueDocumentIndexOperation } = require('./documentIndexOperations');
const { validateAllowedRoleIds, validateDocumentDepartment } = require('./documentAuthorization');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const leaseMs = 120000;

function failedFileSummary(failedFiles) {
  const details = failedFiles.map(({ path: filePath, stage }) =>
    `${String(filePath).replaceAll('\r', ' ').replaceAll('\n', ' ').slice(0, 160)} (${stage})`
  );
  return `${failedFiles.length} file(s) failed during synchronization: ${details.join(', ')}. ` +
    'Other files continued; failed files will be retried on the next sync.';
}

async function refreshSourceAcl(user, documentId, source, acl) {
  const sourceId = source.id;
  await prisma.$transaction(async (db) => {
    const owned = await db.connectorSource.updateMany({
      where: { id: source.id, lease_id: source.lease_id, enabled: true, lease_until: { gt: new Date() } },
      data: { lease_until: new Date(Date.now() + leaseMs) },
    });
    if (!owned.count) throw new Error('The Drive sync lease expired');
    const document = await db.document.findFirst({
      where: {
        id: documentId, source_acl_source_id: sourceId,
        department: { workspace: { id: user.workspace_id, org_id: user.org_id } },
      },
      select: { source_acl_identities: true, source_acl_expires_at: true, access_version: true },
    });
    if (!document) return;
    const changed = JSON.stringify(document.source_acl_identities) !== JSON.stringify(acl.identities) ||
      Boolean(document.source_acl_expires_at) !== Boolean(acl.expiresAt);
    const updated = await db.document.updateMany({
      where: { id: documentId, source_acl_source_id: sourceId, access_version: document.access_version },
      data: {
        source_acl_identities: acl.identities, source_acl_expires_at: acl.expiresAt,
        ...(changed && { access_version: { increment: 1 } }),
      },
    });
    if (changed && updated.count) await queueDocumentIndexOperation(db, {
      org_id: user.org_id, workspace_id: user.workspace_id, document_id: documentId,
    }, 'Access');
  });
}

async function syncSource(source, renew) {
  const account = await prisma.user.findUnique({ where: { id: source.owner_id }, select: principalSelect });
  if (!account?.active) throw new Error('The connector owner is inactive');
  const user = principalFromUser(account);
  if (user.org_id !== source.org_id || user.workspace_id !== source.workspace_id ||
      (!user.is_owner && (user.role_scope_review_required ||
        !['documents:upload', 'documents:delete'].every((permission) => user.permissions.includes(permission))))) {
    throw new Error('The connector owner no longer has workspace publishing permissions');
  }
  if (source.kind === 'drive' && !user.is_owner && !user.permissions.includes('drive:import')) {
    throw new Error('The connector owner no longer has Drive import permission');
  }
  if (remoteKind(source.kind) && !user.is_owner &&
      (user.role_scope === 'department' || !user.permissions.includes('workspace:manage'))) {
    throw new Error('The connector owner no longer has workspace management permission');
  }
  const department = await validateDocumentDepartment(prisma, user, source.department_id);
  const roles = await validateAllowedRoleIds(prisma, source.role_ids, user, source.department_id);
  if (department.error || roles.error) throw new Error('The connector department or role grants changed');

  const adapter = await adapters[source.kind](source, renew);
  const snapshot = await adapter.discover();
  if (!Array.isArray(snapshot) || snapshot.length > 1000 ||
      new Set(snapshot.map(({ id }) => id)).size !== snapshot.length) {
    throw new Error('The connector snapshot is incomplete or exceeds 1,000 supported files');
  }
  await renew();
  const existing = await prisma.connectorFile.findMany({ where: { source_id: source.id } });
  const byExternalId = new Map(existing.map((file) => [file.external_id, file]));
  const documents = await prisma.document.findMany({
    where: {
      id: { in: existing.map(({ document_id }) => document_id) },
      department: { workspace: { id: user.workspace_id, org_id: user.org_id } },
    },
    select: { id: true, status: true, stage: true },
  });
  const byDocument = new Map(documents.map((document) => [document.id, document]));

  let incompletePermissions = 0;
  const failedFiles = [];
  for (const file of snapshot) {
    await renew();
    const record = byExternalId.get(file.id);
    if (record?.suppressed) continue;
    const document = byDocument.get(record?.document_id);
    const acl = adapter.permissionSnapshot ? await adapter.permissionSnapshot(file.id) : null;
    if (acl) {
      await renew();
      if (record) await refreshSourceAcl(user, record.document_id, source, acl);
      if (!acl.complete) {
        incompletePermissions++;
        continue;
      }
      if (!acl.identities.length) continue;
    }
    if (document && document.status === 'Indexed' && document.stage === 'Complete' &&
        record.source_version === file.version && record.relative_path === file.path) continue;
    if (document?.status === 'Processing') continue;
    const parent = path.posix.dirname(file.path);
    const folderPath = ['Connector ' + source.id, ...(parent === '.' ? [] : [parent])].join('/');
    let buffer;
    try {
      buffer = await adapter.read(file);
    } catch (error) {
      logInternalError('[connector] file read failed', error);
      failedFiles.push({ path: file.path || file.id, stage: 'read' });
      continue;
    }
    await renew();
    let result;
    try {
      result = await ingestDocument({
        user, buffer, filename: path.posix.basename(file.path), folderPath,
        allowedRoleIds: (source.configuration?.subfolder_roles && source.configuration.subfolder_roles[parent]) || source.role_ids, departmentId: source.department_id, sourceKind: source.kind, sourceConnectorId: source.id, sourceName: source.name,
        ...(acl && { sourceAcl: { ...acl, sourceId: source.id, leaseId: source.lease_id } }),
      });
    } catch (error) {
      logInternalError('[connector] file queue failed', error);
      failedFiles.push({ path: file.path || file.id, stage: 'queue' });
      continue;
    }
    if (result.status >= 400) {
      logInternalError('[connector] file queue failed', new Error('Could not queue document indexing'), result?.status);
      failedFiles.push({ path: file.path || file.id, stage: 'queue' });
      continue;
    }
    if (typeof result.body?.document_id !== 'string') {
      throw new Error('The connector ingestion response did not include a document ID');
    }
    if (record && record.document_id !== result.body.document_id &&
        !await removeConnectorDocument(user, source.id, record.document_id)) {
      throw new Error('A prior source copy could not be retired');
    }
    const identity = { source_id: source.id, external_id: file.id };
    const data = { relative_path: file.path, source_version: file.version,
                   access: file.access, document_id: result.body.document_id };
    await prisma.connectorFile.upsert({
      where: { source_id_external_id: identity }, create: { ...identity, ...data }, update: data,
    });
  }

  const discovered = new Set(snapshot.map(({ id }) => id));
  for (const file of existing) {
    if (discovered.has(file.external_id)) continue;
    await renew();
    if (!await removeConnectorDocument(user, source.id, file.document_id)) {
      throw new Error('A removed source document is busy or can no longer be managed');
    }
    await prisma.connectorFile.deleteMany({
      where: { source_id: source.id, external_id: file.external_id, document_id: file.document_id },
    });
  }
  return { incompletePermissions, failedFiles };
}

async function nextConnectorSync() {
  const now = new Date();
  const ready = {
    enabled: true, next_sync_at: { lte: now }, ...(offline() && { kind: 'folder' }),
    OR: [{ lease_until: null }, { lease_until: { lt: now } }],
  };
  const source = await prisma.connectorSource.findFirst({ where: ready, orderBy: { next_sync_at: 'asc' } });
  if (!source) return;
  const lease_id = randomUUID();
  const lease_until = new Date(Date.now() + leaseMs);
  const found = await prisma.connectorSource.updateMany({ where: { ...ready, id: source.id }, data: { lease_id, lease_until } });
  if (!found.count) return;
  const owned = { id: source.id, lease_id };
  async function renew() {
    const lease = await prisma.connectorSource.updateMany({
      where: { ...owned, enabled: true, lease_until: { gt: new Date() } },
      data: { lease_until: new Date(Date.now() + leaseMs) },
    });
    if (!lease.count) throw new Error('The connector was disabled or its sync lease expired');
  }

  let result;
  try {
    const { incompletePermissions, failedFiles } = await syncSource({ ...source, lease_id }, renew);
    const errors = [];
    if (incompletePermissions) {
      errors.push(`Drive permissions could not be verified for ${incompletePermissions} files. Their copies are hidden.`);
    }
    if (failedFiles.length) errors.push(failedFileSummary(failedFiles));
    result = errors.length
      ? { last_error: errors.join(' ') }
      : { last_success: new Date(), last_error: null };
  } catch (error) {
    logInternalError('[connector] synchronization failed', error);
    if (source.kind === 'drive') {
      await prisma.$transaction(async (db) => {
        const current = await db.connectorSource.updateMany({
          where: owned, data: { last_error: 'Drive permissions could not be refreshed' },
        });
        if (current.count) {
          await db.document.updateMany({
            where: { source_acl_source_id: source.id, source_acl_expires_at: { not: null } },
            data: { source_acl_expires_at: null, access_version: { increment: 1 } },
          });
        }
      });
    }
    const status = error.response?.status;
    const message = status === 429 ? 'The source provider is rate limiting sync.'
      : status === 401 || status === 403 ? 'The source rejected its credentials or read permissions.'
      : 'Sync failed. Check source availability, permissions and pending indexing.';
    result = { last_error: message };
  } finally {
    await prisma.connectorSource.updateMany({
      where: owned,
      data: { ...result, lease_id: null, lease_until: null, next_sync_at: new Date(Date.now() + source.interval_secs * 1000) },
    });
  }
}

function startConnectorWorker() {
  async function poll() {
    try {
      await nextConnectorSync();
    } catch (error) {
      logInternalError('[connector] scheduler failed', error);
    } finally {
      setTimeout(poll, 15000).unref();
    }
  }
  setTimeout(poll, 15000).unref();
}

module.exports = { startConnectorWorker, nextConnectorSync, syncSource };
