const { PrismaClient } = require('@prisma/client');
const { encryptToken } = require('../utils/integrationSecurity');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { filterAnswerHistory } = require('../services/answerHistoryAccess');
const { canViewPersonalData, maskPersonalPayload } = require('../services/piiMasking');
const { manageableDepartmentIds } = require('../services/userPrincipal');
const { workspaceChatIntent } = require('../services/workspaceConversation');
const audit = require('../utils/audit');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();

const DEFAULT_SEARCH_SETTINGS = Object.freeze({
  default_mode: 'auto',
  top_k: 12,
  context_chunks: 5,
  rerank_min_score: -6.0,
  dense_weight: 1.0,
  bm25_weight: 1.0,
  versioned_search: true,
  semantic_cache_enabled: true,
  max_output_tokens: 512,
});

const DEFAULT_DOC_PROCESSING = Object.freeze({
  chunking_strategy: 'structure',
  child_chunk_words: 100,
  chunk_overlap_words: 20,
  parent_context_enabled: false,
  contextual_retrieval_enabled: false,
  ocr_char_threshold: 50,
  scanned_page_ratio_threshold: 0.3,
  visual_enabled: true,
});

function handlePrismaError(res, err, label) {
  if (err?.code === 'P2002') return res.status(409).json({ error: 'A record with that name already exists.' });
  if (err?.code === 'P2025') return res.status(404).json({ error: 'Record not found.' });
  logInternalError(label, err, 500);
  return res.status(500).json({ error: 'Internal server error' });
}

function csvCell(value) {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function cleanString(value, max = 120) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function safeTokenEncrypt(raw) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) return undefined;
  return encryptToken(raw.trim());
}

// ─── Query History ──────────────────────────────────────────────────────────

function buildQueryHistoryWhere(req) {
  const departmentIds = manageableDepartmentIds(req.user);
  const where = {
    org_id: req.user.org_id,
    workspace_id: req.user.workspace_id,
    ...(departmentIds && { query_department_id: { in: departmentIds } }),
  };
  const feedback = String(req.query.feedback || 'any').toLowerCase();
  if (feedback === 'positive' || feedback === 'up') where.rating = 'up';
  else if (feedback === 'negative' || feedback === 'down') where.rating = 'down';
  else if (feedback === 'none') where.rating = null;

  const q = cleanString(req.query.q, 200);
  if (q && canViewPersonalData(req.user)) {
    where.OR = [
      { question: { contains: q, mode: 'insensitive' } },
      { answer: { contains: q, mode: 'insensitive' } },
    ];
  }

  const createdAt = {};
  if (req.query.from) {
    const d = new Date(String(req.query.from));
    if (!Number.isNaN(d.getTime())) createdAt.gte = d;
  }
  if (req.query.to) {
    const d = new Date(String(req.query.to));
    if (!Number.isNaN(d.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to))) d.setUTCHours(23, 59, 59, 999);
      createdAt.lte = d;
    }
  }
  if (Object.keys(createdAt).length) where.created_at = createdAt;
  return where;
}

async function findQueryHistoryRows(req, { where, take, orderBy, select }) {
  const raw = canViewPersonalData(req.user);
  const query = raw ? '' : cleanString(req.query.q, 200).toLowerCase();
  const entries = [];
  let cursor;
  while (entries.length < take) {
    const rows = await prisma.aiAnswerHistory.findMany({
      where, take, orderBy, select, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    for (const row of rows) {
      const entry = raw ? row : maskPersonalPayload(row);
      if (!query || [entry.question, entry.answer].some((value) => value.toLowerCase().includes(query))) entries.push(entry);
    }
    if (rows.length < take) break;
    cursor = rows[rows.length - 1].id;
  }
  return entries.slice(0, take);
}

function viewerEmail(req, email) {
  return canViewPersonalData(req.user) ? email : maskPersonalPayload(email);
}

async function listQueryHistory(req, res) {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const where = buildQueryHistoryWhere(req);
    const raw = canViewPersonalData(req.user);
    const maskedSearch = raw ? '' : cleanString(req.query.q, 200).toLowerCase();
    const entries = [];
    const take = Math.max(100, limit);
    let cursor;
    while (entries.length < limit) {
      const rows = await findQueryHistoryRows(req, {
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
        select: {
          id: true,
          user_id: true,
          question: true,
          answer: true,
          sources: true,
          context_document_versions: true,
          rating: true,
          has_answer: true,
          model: true,
          latency_ms: true,
          sql: true,
          created_at: true,
        },
      });
      // Older document listings lack the access revisions needed to share them.
      const trackable = rows.filter((row) => row.model !== 'system' || row.context_document_versions ||
        workspaceChatIntent(row.question));
      const { visibleEntries } = await filterAnswerHistory(prisma, req.user, trackable);
      for (const { sources: _sources, context_document_versions: _contextVersions, ...row } of visibleEntries) {
        const entry = raw ? row : maskPersonalPayload(row);
        if (!maskedSearch || [entry.question, entry.answer].some((value) => value.toLowerCase().includes(maskedSearch))) {
          entries.push(entry);
        }
      }
      if (rows.length < take) break;
      cursor = rows[rows.length - 1].id;
    }
    return res.json({ entries: entries.slice(0, limit) });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listQueryHistory failed');
  }
}

function queryHistoryUsers(req, rows) {
  const userIds = [...new Set(rows.map((row) => row.user_id).filter(Boolean))];
  if (!userIds.length) return [];
  return prisma.user.findMany({
    where: { id: { in: userIds }, department: { workspace: { org_id: req.user.org_id } } },
    select: { id: true, email: true, role: { select: { name: true } } },
  });
}

async function exportQueryHistory(req, res) {
  try {
    const where = buildQueryHistoryWhere(req);
    const rows = await findQueryHistoryRows(req, {
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 1000,
      select: {
        id: true,
        user_id: true,
        question: true,
        answer: true,
        rating: true,
        has_answer: true,
        model: true,
        latency_ms: true,
        sql: true,
        created_at: true,
      },
    });
    const userIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
    const users = userIds.length
      ? await prisma.user.findMany({
        where: { id: { in: userIds }, department: { workspace: { org_id: req.user.org_id } } },
        select: { id: true, email: true },
      })
      : [];
    const userMap = new Map(users.map((u) => [u.id, viewerEmail(req, u.email)]));
    await audit.log(req, 'query_history.export', { type: 'query_history' }, { count: rows.length });
    if (String(req.query.format || 'csv').toLowerCase() === 'json') {
      return res
        .set('Content-Type', 'application/json')
        .set('Content-Disposition', 'attachment; filename="ekip-query-history.json"')
        .set('Cache-Control', 'private, no-store')
        .send(JSON.stringify(rows.map((r) => ({ ...r, user_email: userMap.get(r.user_id) || 'Unknown' })), null, 2));
    }
    const header = ['id', 'created_at', 'user_email', 'mode', 'rating', 'has_answer', 'model', 'latency_ms', 'question', 'answer'].join(',');
    const lines = rows.map((r) => [
      csvCell(r.id),
      csvCell(r.created_at.toISOString()),
      csvCell(userMap.get(r.user_id) || 'Unknown'),
      csvCell(r.sql ? 'SQL' : 'Search'),
      csvCell(r.rating || 'N/A'),
      csvCell(r.has_answer),
      csvCell(r.model),
      csvCell(r.latency_ms ?? ''),
      csvCell(r.question),
      csvCell(r.answer),
    ].join(','));
    return res
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', 'attachment; filename="ekip-query-history.csv"')
      .set('Cache-Control', 'private, no-store')
      .send([header, ...lines].join('\n'));
  } catch (err) {
    return handlePrismaError(res, err, '[admin] exportQueryHistory failed');
  }
}

// ─── Workspace API Keys (admin view) ────────────────────────────────────────

async function listWorkspaceApiKeys(req, res) {
  try {
    const keys = await prisma.publicApiKey.findMany({
      where: { org_id: req.user.org_id, workspace_id: req.user.workspace_id },
      orderBy: { created_at: 'desc' },
      take: 200,
      select: {
        id: true,
        name: true,
        user_id: true,
        role_id: true,
        is_owner: true,
        created_at: true,
        expires_at: true,
        revoked_at: true,
        user: { select: { email: true } },
      },
    });
    return res.set('Cache-Control', 'private, no-store').json({
      keys: keys.map(({ user, ...k }) => ({ ...k, owner_email: user?.email || null })),
    });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listWorkspaceApiKeys failed');
  }
}

async function revokeWorkspaceApiKey(req, res) {
  try {
    const result = await prisma.publicApiKey.updateMany({
      where: {
        id: req.params.id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        revoked_at: null,
      },
      data: { revoked_at: new Date() },
    });
    if (!result.count) return res.status(404).json({ error: 'API key not found or already revoked.' });
    await audit.log(req, 'admin.revoke_api_key', { type: 'public_api_key', id: req.params.id });
    return res.status(204).end();
  } catch (err) {
    return handlePrismaError(res, err, '[admin] revokeWorkspaceApiKey failed');
  }
}


module.exports = {
  listQueryHistory,
  exportQueryHistory,
  listWorkspaceApiKeys,
  revokeWorkspaceApiKey,
};
