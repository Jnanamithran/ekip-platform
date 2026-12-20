const { logInternalError } = require('../utils/logging');
const { canViewPersonalData, maskPersonalText, maskPersonalPayload } = require('../services/piiMasking');
const axios = require('axios');
const { timingSafeEqual } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { roleOptions, validId, validRoleSelection, resolveRole, toRbac } = require('../services/adminRetrievalScope');
const { currentPrincipal, holdsPermissions } = require('../services/roleHierarchy');
const { PLAYGROUND_RUN } = require('../utils/permissions');
const { randomUUID } = require('node:crypto');

const prisma = new PrismaClient();
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const STAGES = ['dense', 'bm25', 'rrf', 'reranker'];
const MAX_TRACE_DOCS = 80;
const TRACE_RETENTION_DAYS = Math.min(3650, Math.max(1,
  Number.parseInt(process.env.RETRIEVAL_TRACE_RETENTION_DAYS || '30', 10) || 30));

async function options(req, res) {
  try {
    res.set('Cache-Control', 'no-store').json(await roleOptions(prisma, req.user));
  } catch (error) {
    logInternalError('[playground] options failed', error);
    res.status(500).json({ error: 'Could not load playground access options' });
  }
}

async function documentVersions(db, caller, selected, ids) {
  if (!ids.length) return {};
  const rows = await db.document.findMany({
    where: {
      id: { in: ids }, AND: [documentAccessWhere(caller), documentAccessWhere(selected)],
    },
    select: { id: true, access_version: true },
  });
  return Object.fromEntries(rows.map((row) => [row.id, row.access_version]));
}

async function readSelection(db, user, selection) {
  const caller = await currentPrincipal(db, user);
  if (!caller || !holdsPermissions(caller, [PLAYGROUND_RUN, 'documents:search'])) return null;
  const selected = await resolveRole(db, caller, selection);
  return selected && { caller, selected };
}

function stableScope(user) {
  const rbac = toRbac(user);
  return { ...rbac, department_ids: [...rbac.department_ids].sort() };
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
  if (!validRoleSelection(req.body) || !Array.isArray(ids) || ids.length > MAX_TRACE_DOCS ||
      !ids.every(validId) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Invalid playground authorization request' });
  }
  try {
    const documents = await prisma.$transaction(async (db) => {
      const selection = await readSelection(db, req.user, req.body);
      return selection && documentVersions(db, selection.caller, selection.selected, ids);
    }, { isolationLevel: 'RepeatableRead' });
    if (!documents) return res.status(403).json({ error: 'Choose a role below your role and within your playground access' });
    return res.set('Cache-Control', 'no-store').json({ documents });
  } catch (error) {
    logInternalError('[playground] authorization failed', error);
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
  if (!validRoleSelection(req.body) || !query || query.length > 2000) {
    return res.status(400).json({ error: 'Choose a role and enter a query of up to 2000 characters' });
  }
  try {
    const selection = await prisma.$transaction(
      (db) => readSelection(db, req.user, req.body), { isolationLevel: 'RepeatableRead' }
    );
    if (!selection) return res.status(403).json({ error: 'Choose a role below your role and within your playground access' });
    const { caller, selected } = selection;
    const response = await axios.post(`${AI_SERVICE_URL}/playground`, {
      query, rbac: toRbac(selected), caller_rbac: toRbac(caller),
      versioned_search: true,
      token: req.headers['x-ai-token'], settings: req.body.settings ?? {},
    }, {
      headers: { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY || '' },
      timeout: 180_000,
    });
    const versions = traceVersions(response.data);
    if (!versions) return res.status(502).json({ error: 'AI service returned an invalid playground trace' });

    const ids = Object.keys(versions);
    const current = await prisma.$transaction(async (db) => {
      const fresh = await readSelection(db, caller, req.body);
      if (!fresh || !isDeepStrictEqual(stableScope(caller), stableScope(fresh.caller)) ||
          !isDeepStrictEqual(stableScope(selected), stableScope(fresh.selected))) return null;
      return {
        revisions: await documentVersions(db, fresh.caller, fresh.selected, ids),
        rawAllowed: canViewPersonalData(fresh.caller) && canViewPersonalData(fresh.selected),
      };
    }, { isolationLevel: 'RepeatableRead' });
    if (!current || ids.some((id) => current.revisions[id] !== versions[id])) {
      return res.status(409).json({ error: 'Access changed while the playground was running. Run the query again.' });
    }
    const redact = !current.rawAllowed;
    const visible = redact ? maskPersonalPayload(response.data) : response.data;
    const savedQuery = redact ? maskPersonalText(query) : query;
    const { stages, context_chunk_ids, context_document_versions, prompt, answer, sources, model, settings, timings_ms } = visible;
    const tokenCounts = response.data.token_counts && typeof response.data.token_counts === 'object'
      ? response.data.token_counts : { prompt: null, output: null };
    const trace = {
      stages, context_chunk_ids, context_document_versions, prompt, answer, sources, model, settings, timings_ms,
      token_counts: tokenCounts,
      ...(response.data.conflict === true && { conflict: true }),
    };
    const traceId = randomUUID();
    const createdAt = new Date();
    const safeCount = (count) => Number.isSafeInteger(count) && count >= 0 ? count : null;
    const latencyMs = Number.isFinite(timings_ms?.total) && timings_ms.total >= 0 ? timings_ms.total : 0;
    const retainedSince = new Date(Date.now() - TRACE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await prisma.$transaction([
      prisma.retrievalTrace.deleteMany({ where: { org_id: caller.org_id, created_at: { lt: retainedSince } } }),
      prisma.retrievalTrace.create({ data: {
        id: traceId, actor_id: caller.user_id, org_id: caller.org_id, workspace_id: caller.workspace_id,
        department_id: selected.is_owner ? caller.department_id : selected.department_id,
        selected_role_id: selected.role_id,
        selected_department_id: selected.is_owner ? null : selected.department_id,
        query: savedQuery, trace, latency_ms: latencyMs,
        prompt_tokens: safeCount(tokenCounts.prompt), output_tokens: safeCount(tokenCounts.output),
        created_at: createdAt,
      } }),
    ]);
    const publicTrace = Object.fromEntries(
      Object.entries(trace).filter(([key]) => key !== 'context_document_versions')
    );
    return res.set('Cache-Control', 'no-store').json({ id: traceId, query: savedQuery, created_at: createdAt, ...publicTrace });
  } catch (error) {
    const status = error.response?.status;
    if (status === 422) return res.status(400).json({ error: 'Check the playground tuning limits' });
    if (status === 403 || status === 409) {
      return res.status(409).json({ error: 'Access changed while the playground was running. Run the query again.' });
    }
    logInternalError('[playground] run failed', error);
    return res.status(502).json({ error: 'Could not complete the playground query' });
  }
}

async function listTraces(req, res) {
  try {
    const traces = await prisma.retrievalTrace.findMany({
      where: { actor_id: req.user.user_id, org_id: req.user.org_id, workspace_id: req.user.workspace_id },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 50,
      select: { id: true, query: true, created_at: true, latency_ms: true, prompt_tokens: true, output_tokens: true },
    });
    return res.set('Cache-Control', 'no-store').json({ traces });
  } catch (error) {
    logInternalError('[playground] trace history failed', error);
    return res.status(500).json({ error: 'Could not load retrieval traces' });
  }
}

async function getTrace(req, res) {
  try {
    const record = await prisma.retrievalTrace.findFirst({
      where: { id: req.params.id, actor_id: req.user.user_id, org_id: req.user.org_id, workspace_id: req.user.workspace_id },
    });
    if (!record) return res.status(404).json({ error: 'Retrieval trace not found' });
    const selection = await prisma.$transaction((db) => readSelection(db, req.user, {
      role_id: record.selected_role_id, department_id: record.selected_department_id,
    }), { isolationLevel: 'RepeatableRead' });
    if (!selection) return res.status(404).json({ error: 'Retrieval trace is no longer accessible' });
    const versions = record.trace?.context_document_versions;
    if (!versions || typeof versions !== 'object' || Array.isArray(versions) || Object.keys(versions).length > MAX_TRACE_DOCS) {
      return res.status(404).json({ error: 'Retrieval trace is no longer accessible' });
    }
    const current = await prisma.$transaction((db) => documentVersions(
      db, selection.caller, selection.selected, Object.keys(versions),
    ), { isolationLevel: 'RepeatableRead' });
    if (Object.keys(versions).some((id) => current[id] !== versions[id])) {
      return res.status(404).json({ error: 'Retrieval trace is no longer accessible' });
    }
    const trace = { id: record.id, query: record.query, created_at: record.created_at, ...record.trace };
    const rawAllowed = canViewPersonalData(selection.caller) && canViewPersonalData(selection.selected);
    return res.set('Cache-Control', 'no-store').json(rawAllowed ? trace : maskPersonalPayload(trace));
  } catch (error) {
    logInternalError('[playground] trace lookup failed', error);
    return res.status(500).json({ error: 'Could not load retrieval trace' });
  }
}

module.exports = { options, authorizeContext, run, listTraces, getTrace };
