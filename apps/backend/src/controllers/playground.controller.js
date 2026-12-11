const axios = require('axios');
const { timingSafeEqual } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');

const prisma = new PrismaClient();
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const SEARCH_PERMISSION = 'documents:search';
const STAGES = ['dense', 'bm25', 'rrf', 'reranker'];
const MAX_TRACE_DOCS = 80;

function departmentWhere(user) {
  return {
    workspace: { id: user.workspace_id, org_id: user.org_id },
    ...(!user.is_owner && { id: { in: user.department_ids || [user.department_id] } }),
  };
}

function roleWhere(user) {
  return {
    org_id: user.org_id,
    scope_review_required: false,
    OR: [
      { is_owner: false, permissions: { has: SEARCH_PERMISSION } },
      ...(user.is_owner ? [{ is_owner: true }] : []),
    ],
  };
}

const roleSelect = { id: true, name: true, is_owner: true, scope: true, department_id: true };

async function options(req, res) {
  try {
    const departments = await prisma.department.findMany({
      where: departmentWhere(req.user), select: { id: true, name: true }, orderBy: { name: 'asc' },
    });
    const roles = await prisma.organizationRole.findMany({
      where: {
        ...roleWhere(req.user),
        AND: [{ OR: [
          { scope: 'organization' },
          { scope: 'department', department_id: { in: departments.map(({ id }) => id) } },
        ] }],
      },
      select: roleSelect,
      orderBy: { name: 'asc' },
    });
    res.set('Cache-Control', 'no-store').json({ roles, departments });
  } catch (error) {
    console.error('[playground] options failed:', error.message);
    res.status(500).json({ error: 'Could not load playground access options' });
  }
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function validSelection(body) {
  return validId(body?.role_id) && (body.department_id == null || validId(body.department_id));
}

async function resolveSelection(user, { role_id, department_id }) {
  const role = await prisma.organizationRole.findFirst({
    where: { id: role_id, ...roleWhere(user) }, select: roleSelect,
  });
  if (!role) return null;
  if (role.is_owner) {
    return user.is_owner && department_id == null ? { ...user, role_id } : null;
  }
  if (!department_id || (role.scope !== 'organization' && (
    role.scope !== 'department' || role.department_id !== department_id
  ))) return null;
  const department = await prisma.department.findFirst({
    where: { AND: [departmentWhere(user), { id: department_id }] }, select: { id: true },
  });
  if (!department) return null;
  return {
    org_id: user.org_id, workspace_id: user.workspace_id, department_id,
    department_ids: [department_id], authorized_department_ids: [],
    role_id, role_scope: role.scope, role_department_id: role.department_id,
    is_owner: false,
  };
}

function toRbac(user) {
  return {
    org_id: user.org_id, workspace_id: user.workspace_id, department_id: user.department_id,
    department_ids: user.department_ids || [user.department_id],
    role_id: user.role_id, allowed_role_ids: [user.role_id], is_owner: user.is_owner,
  };
}

async function documentVersions(caller, selected, ids) {
  if (!ids.length) return {};
  const rows = await prisma.document.findMany({
    where: {
      id: { in: ids }, AND: [documentAccessWhere(caller), documentAccessWhere(selected)],
    },
    select: { id: true, access_version: true },
  });
  return Object.fromEntries(rows.map((row) => [row.id, row.access_version]));
}

function hasServiceKey(header) {
  const configured = Buffer.from(process.env.AI_SERVICE_API_KEY || '');
  const supplied = Buffer.from(header || '');
  return configured.length >= 32 && supplied.length === configured.length && timingSafeEqual(supplied, configured);
}

async function authorizeContext(req, res) {
  if (!hasServiceKey(req.get('x-ekip-service-key'))) {
    return res.status(401).json({ error: 'Invalid service credentials' });
  }
  const ids = req.body?.document_ids;
  if (!validSelection(req.body) || !Array.isArray(ids) || ids.length > MAX_TRACE_DOCS ||
      !ids.every(validId) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Invalid playground authorization request' });
  }
  try {
    const selected = await resolveSelection(req.user, req.body);
    if (!selected) return res.status(403).json({ error: 'Role or department is outside your playground access' });
    return res.set('Cache-Control', 'no-store').json({ documents: await documentVersions(req.user, selected, ids) });
  } catch (error) {
    console.error('[playground] authorization failed:', error.message);
    return res.status(500).json({ error: 'Could not verify playground document access' });
  }
}

function traceVersions(trace) {
  const versions = trace?.context_document_versions;
  if (!versions || typeof versions !== 'object' || Array.isArray(versions)) return null;
  const ids = Object.keys(versions);
  if (ids.length > MAX_TRACE_DOCS || ids.some((id) => !validId(id) ||
    !Number.isInteger(versions[id]) || versions[id] < 1)) return null;
  const allowed = new Set(ids);
  const validRows = (rows, limit) => Array.isArray(rows) && rows.length <= limit &&
    rows.every((row) => allowed.has(row?.document_id));
  if (!trace.stages || Object.keys(trace.stages).length !== STAGES.length ||
      !STAGES.every((stage) => validRows(trace.stages[stage], 40)) || !validRows(trace.sources, 4)) return null;
  return versions;
}

async function run(req, res) {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!validSelection(req.body) || !query || query.length > 2000) {
    return res.status(400).json({ error: 'Choose a role and enter a query of up to 2000 characters' });
  }
  try {
    const selected = await resolveSelection(req.user, req.body);
    if (!selected) return res.status(403).json({ error: 'Role or department is outside your playground access' });
    const response = await axios.post(`${AI_SERVICE_URL}/playground`, {
      query, rbac: toRbac(selected), caller_rbac: toRbac(req.user),
      token: req.headers['x-ai-token'], settings: req.body.settings ?? {},
    }, {
      headers: { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY || '' },
      timeout: 180_000,
    });
    const versions = traceVersions(response.data);
    if (!versions) return res.status(502).json({ error: 'AI service returned an invalid playground trace' });

    const currentSelection = await resolveSelection(req.user, req.body);
    const ids = Object.keys(versions);
    const current = currentSelection && await documentVersions(req.user, currentSelection, ids);
    if (!current || ids.some((id) => current[id] !== versions[id])) {
      return res.status(409).json({ error: 'Access changed while the playground was running. Run the query again.' });
    }
    const { stages, context_chunk_ids, prompt, answer, sources, model, settings, timings_ms } = response.data;
    return res.set('Cache-Control', 'no-store').json({
      stages, context_chunk_ids, prompt, answer, sources, model, settings, timings_ms,
    });
  } catch (error) {
    const status = error.response?.status;
    if (status === 422) return res.status(400).json({ error: 'Check the playground tuning limits' });
    if (status === 403 || status === 409) {
      return res.status(409).json({ error: 'Access changed while the playground was running. Run the query again.' });
    }
    console.error('[playground] run failed:', error.message);
    return res.status(502).json({ error: 'Could not complete the playground query' });
  }
}

module.exports = { options, authorizeContext, run };
