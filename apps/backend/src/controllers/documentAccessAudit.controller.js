const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere, effectiveDocumentRoles } = require('../services/documentAuthorization');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const qdrantUrl = (process.env.QDRANT_URL || 'http://localhost:6333').replace(/\/$/, '');
const pageSize = 20;

async function inspectTextIndex(user, document, roles) {
  if (document.status !== 'Indexed') return 'not_indexed';
  const match = (key, value) => ({ key, match: { value } });
  const must = [
    match('org_id', user.org_id),
    match('workspace_id', user.workspace_id),
    match('document_id', document.id),
    document.index_version ? match('index_version', document.index_version) : { is_empty: { key: 'index_version' } },
  ];
  const expectedAcl = {
    must: [
      match('acl_revision', document.access_version),
      match('department_id', document.department_id),
      ...roles.map((id) => match('allowed_role_ids', id)),
      roles.length
        ? { key: 'allowed_role_ids', values_count: { gte: roles.length, lte: roles.length } }
        : { is_empty: { key: 'allowed_role_ids' } },
    ],
  };
  try {
    const { data } = await axios.post(
      qdrantUrl + '/collections/ekip_documents_hybrid/points/scroll',
      {
        limit: 1, with_payload: false, with_vector: false,
        filter: { must, must_not: [match('index_pending', true), expectedAcl] },
      },
      { timeout: 3000 },
    );
    return data.result.points.length ? 'drift' : 'no_detected_drift';
  } catch {
    return 'unavailable';
  }
}

async function list(req, res) {
  try {
    const { user } = req;
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const page = await prisma.document.findMany({
      where: { ...documentAccessWhere(user, { manageAccess: true }), ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' },
      take: pageSize + 1,
      select: {
        id: true, filename: true, status: true, index_version: true, access_version: true,
        department_id: true, department: { select: { name: true } },
        inherits_folder_permissions: true,
        allowed_roles: { select: { role_id: true } },
        folder: { select: { allowed_roles: { select: { role_id: true } } } },
      },
    });
    const documents = page.slice(0, pageSize);
    const departments = [...new Set(documents.map((document) => document.department_id))];
    const roleIds = [...new Set(documents.flatMap(effectiveDocumentRoles))];
    const roles = await prisma.organizationRole.findMany({
      where: { org_id: user.org_id, id: { in: roleIds } },
      select: {
        id: true, name: true, scope: true, department_id: true, scope_review_required: true,
        is_owner: true, permissions: true,
        users: {
          where: {
            active: true,
            department: { workspace: { id: user.workspace_id, org_id: user.org_id } },
            OR: [{ department_id: { in: departments } }, { authorized_departments: { some: { department_id: { in: departments } } } }],
          },
          select: {
            department_id: true,
            authorized_departments: { where: { department_id: { in: departments } }, select: { department_id: true } },
          },
        },
      },
    });
    const byId = new Map(roles.map((role) => [role.id, role]));
    const findings = await Promise.all(documents.map(async (document) => {
      const ids = effectiveDocumentRoles(document);
      const grants = ids.map((id) => {
        const role = byId.get(id);
        const eligible = role && !role.scope_review_required &&
          (role.scope !== 'department' || role.department_id === document.department_id);
        const searchable = eligible && (role.is_owner || role.permissions.includes('documents:search'));
        const activeReaders = searchable ? role.users.filter((member) =>
          member.department_id === document.department_id ||
          member.authorized_departments.some((grant) => grant.department_id === document.department_id)
        ).length : 0;
        return { id, role: role?.name || 'Unknown role', active_readers: activeReaders, stale: !activeReaders };
      });
      return {
        id: document.id,
        filename: document.filename,
        department: document.department.name,
        inherited: Boolean(document.folder && document.inherits_folder_permissions),
        grants,
        broadly_visible: grants.filter((grant) => grant.active_readers > 0).length >= 3,
        index: await inspectTextIndex(user, document, ids),
      };
    }));
    return res.json({
      documents: findings,
      next_cursor: page.length > pageSize ? documents.at(-1).id : null,
    });
  } catch (error) {
    logInternalError('[document-access-audit] report failed', error);
    return res.status(500).json({ error: 'Could not load the document access report' });
  }
}

module.exports = { list };
