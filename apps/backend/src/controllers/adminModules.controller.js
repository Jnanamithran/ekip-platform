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

// ─── Document Sets ──────────────────────────────────────────────────────────

async function listDocumentSets(req, res) {
  try {
    const sets = await prisma.documentSet.findMany({
      where: { workspace_id: req.user.workspace_id },
      orderBy: { name: 'asc' },
      include: {
        members: {
          select: {
            document_id: true,
            document: { select: { id: true, filename: true, file_type: true, status: true } },
          },
        },
      },
    });
    return res.json({
      document_sets: sets.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        is_public: s.is_public,
        created_at: s.created_at,
        updated_at: s.updated_at,
        documents: s.members.map((m) => m.document),
      })),
    });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listDocumentSets failed');
  }
}

async function saveDocumentSet(req, res) {
  const name = cleanString(req.body?.name, 80);
  const description = cleanString(req.body?.description, 400) || null;
  const isPublic = req.body?.is_public !== false;
  const rawDocIds = Array.isArray(req.body?.document_ids) ? req.body.document_ids : [];
  const docIds = [...new Set(rawDocIds.filter((id) => typeof id === 'string' && id.trim()))].slice(0, 200);
  if (!name) return res.status(400).json({ error: 'Document set name is required.' });

  try {
    const allowedDocs = docIds.length
      ? await prisma.document.findMany({
        where: { id: { in: docIds }, ...documentAccessWhere(req.user) },
        select: { id: true },
      })
      : [];
    if (allowedDocs.length !== docIds.length) {
      return res.status(400).json({ error: 'One or more selected documents are unavailable or unauthorized.' });
    }
    const id = req.params.id;
    const saved = await prisma.$transaction(async (db) => {
      if (id) {
        const existing = await db.documentSet.findFirst({ where: { id, workspace_id: req.user.workspace_id } });
        if (!existing) return null;
        await db.documentSetMember.deleteMany({ where: { set_id: id } });
        return db.documentSet.update({
          where: { id },
          data: {
            name,
            description,
            is_public: isPublic,
            members: { create: docIds.map((document_id) => ({ document_id })) },
          },
          include: { members: { select: { document: { select: { id: true, filename: true, file_type: true, status: true } } } } },
        });
      }
      return db.documentSet.create({
        data: {
          workspace_id: req.user.workspace_id,
          created_by: req.user.user_id,
          name,
          description,
          is_public: isPublic,
          members: { create: docIds.map((document_id) => ({ document_id })) },
        },
        include: { members: { select: { document: { select: { id: true, filename: true, file_type: true, status: true } } } } },
      });
    });
    if (!saved) return res.status(404).json({ error: 'Document set not found.' });
    await audit.log(req, id ? 'document_set.update' : 'document_set.create', { type: 'document_set', id: saved.id }, { document_count: docIds.length });
    return res.status(id ? 200 : 201).json({
      id: saved.id,
      name: saved.name,
      description: saved.description,
      is_public: saved.is_public,
      documents: saved.members.map((m) => m.document),
    });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] saveDocumentSet failed');
  }
}

async function deleteDocumentSet(req, res) {
  try {
    const deleted = await prisma.documentSet.deleteMany({
      where: { id: req.params.id, workspace_id: req.user.workspace_id },
    });
    if (!deleted.count) return res.status(404).json({ error: 'Document set not found.' });
    await audit.log(req, 'document_set.delete', { type: 'document_set', id: req.params.id });
    return res.status(204).end();
  } catch (err) {
    return handlePrismaError(res, err, '[admin] deleteDocumentSet failed');
  }
}

// ─── Slack Bots ─────────────────────────────────────────────────────────────

const sanitizeSlackBot = ({ encrypted_bot_token, encrypted_app_token, ...rest }) => ({
  ...rest,
  has_bot_token: Boolean(encrypted_bot_token),
  has_app_token: Boolean(encrypted_app_token),
});

async function listSlackBots(req, res) {
  try {
    const bots = await prisma.slackBotConfig.findMany({
      where: { workspace_id: req.user.workspace_id },
      orderBy: { name: 'asc' },
    });
    return res.json({ slack_bots: bots.map(sanitizeSlackBot) });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listSlackBots failed');
  }
}

async function saveSlackBot(req, res) {
  const name = cleanString(req.body?.name, 80);
  const channelIds = Array.isArray(req.body?.channel_ids)
    ? [...new Set(req.body.channel_ids.map((c) => cleanString(c, 40)).filter(Boolean))].slice(0, 50)
    : [];
  const assistantId = cleanString(req.body?.assistant_id, 100) || null;
  const respondToDm = Boolean(req.body?.respond_to_dm);
  const enabled = req.body?.enabled !== false;
  if (!name) return res.status(400).json({ error: 'Bot name is required.' });

  try {
    const botToken = safeTokenEncrypt(req.body?.bot_token);
    const appToken = safeTokenEncrypt(req.body?.app_token);
    const id = req.params.id;
    let saved;
    if (id) {
      const existing = await prisma.slackBotConfig.findFirst({ where: { id, workspace_id: req.user.workspace_id } });
      if (!existing) return res.status(404).json({ error: 'Slack bot not found.' });
      saved = await prisma.slackBotConfig.update({
        where: { id },
        data: {
          name,
          channel_ids: channelIds,
          assistant_id: assistantId,
          respond_to_dm: respondToDm,
          enabled,
          ...(botToken && { encrypted_bot_token: botToken }),
          ...(appToken && { encrypted_app_token: appToken }),
        },
      });
    } else {
      saved = await prisma.slackBotConfig.create({
        data: {
          workspace_id: req.user.workspace_id,
          name,
          channel_ids: channelIds,
          assistant_id: assistantId,
          respond_to_dm: respondToDm,
          enabled,
          encrypted_bot_token: botToken || null,
          encrypted_app_token: appToken || null,
        },
      });
    }
    await audit.log(req, id ? 'slack_bot.update' : 'slack_bot.create', { type: 'slack_bot', id: saved.id });
    return res.status(id ? 200 : 201).json(sanitizeSlackBot(saved));
  } catch (err) {
    return handlePrismaError(res, err, '[admin] saveSlackBot failed');
  }
}

async function deleteSlackBot(req, res) {
  try {
    const deleted = await prisma.slackBotConfig.deleteMany({
      where: { id: req.params.id, workspace_id: req.user.workspace_id },
    });
    if (!deleted.count) return res.status(404).json({ error: 'Slack bot not found.' });
    await audit.log(req, 'slack_bot.delete', { type: 'slack_bot', id: req.params.id });
    return res.status(204).end();
  } catch (err) {
    return handlePrismaError(res, err, '[admin] deleteSlackBot failed');
  }
}

// ─── Agent Actions ──────────────────────────────────────────────────────────

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const sanitizeAction = ({ encrypted_auth_token, ...rest }) => ({
  ...rest,
  has_auth_token: Boolean(encrypted_auth_token),
});

async function listActions(req, res) {
  try {
    const actions = await prisma.agentAction.findMany({
      where: { workspace_id: req.user.workspace_id },
      orderBy: { name: 'asc' },
    });
    return res.json({ actions: actions.map(sanitizeAction) });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listActions failed');
  }
}

async function saveAction(req, res) {
  const name = cleanString(req.body?.name, 80);
  const description = cleanString(req.body?.description, 400);
  const method = String(req.body?.method || 'GET').toUpperCase();
  const endpointUrl = cleanString(req.body?.endpoint_url, 500);
  const enabled = req.body?.enabled !== false;
  if (!name || !description || !ALLOWED_METHODS.has(method)) {
    return res.status(400).json({ error: 'Provide a valid name, description, and HTTP method.' });
  }
  try {
    const parsed = new URL(endpointUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
  } catch {
    return res.status(400).json({ error: 'Endpoint URL must be a valid http(s) URL.' });
  }
  let headersJson = {};
  if (req.body?.headers_json && typeof req.body.headers_json === 'object' && !Array.isArray(req.body.headers_json)) {
    headersJson = req.body.headers_json;
  }

  try {
    const authToken = safeTokenEncrypt(req.body?.auth_token);
    const id = req.params.id;
    let saved;
    if (id) {
      const existing = await prisma.agentAction.findFirst({ where: { id, workspace_id: req.user.workspace_id } });
      if (!existing) return res.status(404).json({ error: 'Action not found.' });
      saved = await prisma.agentAction.update({
        where: { id },
        data: {
          name,
          description,
          method,
          endpoint_url: endpointUrl,
          headers_json: headersJson,
          enabled,
          ...(authToken && { encrypted_auth_token: authToken }),
        },
      });
    } else {
      saved = await prisma.agentAction.create({
        data: {
          workspace_id: req.user.workspace_id,
          name,
          description,
          method,
          endpoint_url: endpointUrl,
          headers_json: headersJson,
          enabled,
          encrypted_auth_token: authToken || null,
        },
      });
    }
    await audit.log(req, id ? 'agent_action.update' : 'agent_action.create', { type: 'agent_action', id: saved.id });
    return res.status(id ? 200 : 201).json(sanitizeAction(saved));
  } catch (err) {
    return handlePrismaError(res, err, '[admin] saveAction failed');
  }
}

async function deleteAction(req, res) {
  try {
    const deleted = await prisma.agentAction.deleteMany({
      where: { id: req.params.id, workspace_id: req.user.workspace_id },
    });
    if (!deleted.count) return res.status(404).json({ error: 'Action not found.' });
    await audit.log(req, 'agent_action.delete', { type: 'agent_action', id: req.params.id });
    return res.status(204).end();
  } catch (err) {
    return handlePrismaError(res, err, '[admin] deleteAction failed');
  }
}

// ─── Search Settings ────────────────────────────────────────────────────────

async function getSearchSettings(req, res) {
  try {
    const row = await prisma.searchSettings.findUnique({ where: { workspace_id: req.user.workspace_id } });
    return res.json({ settings: row ? { ...DEFAULT_SEARCH_SETTINGS, ...row } : { workspace_id: req.user.workspace_id, ...DEFAULT_SEARCH_SETTINGS } });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] getSearchSettings failed');
  }
}

async function updateSearchSettings(req, res) {
  const b = req.body || {};
  const defaultMode = ['auto', 'documents', 'sql'].includes(b.default_mode) ? b.default_mode : 'auto';
  const topK = Number(b.top_k);
  const contextChunks = Number(b.context_chunks);
  const rerankMinScore = Number(b.rerank_min_score);
  const denseWeight = Number(b.dense_weight);
  const bm25Weight = Number(b.bm25_weight);
  const maxOutputTokens = Number(b.max_output_tokens);
  if (!Number.isInteger(topK) || topK < 1 || topK > 50 ||
      !Number.isInteger(contextChunks) || contextChunks < 1 || contextChunks > 15 ||
      !Number.isFinite(rerankMinScore) || rerankMinScore < -20 || rerankMinScore > 20 ||
      !Number.isFinite(denseWeight) || denseWeight < 0 || denseWeight > 10 ||
      !Number.isFinite(bm25Weight) || bm25Weight < 0 || bm25Weight > 10 ||
      (denseWeight === 0 && bm25Weight === 0) ||
      !Number.isInteger(maxOutputTokens) || maxOutputTokens < 64 || maxOutputTokens > 4096) {
    return res.status(400).json({ error: 'Invalid search setting bounds.' });
  }
  const data = {
    default_mode: defaultMode,
    top_k: topK,
    context_chunks: contextChunks,
    rerank_min_score: rerankMinScore,
    dense_weight: denseWeight,
    bm25_weight: bm25Weight,
    versioned_search: Boolean(b.versioned_search),
    semantic_cache_enabled: Boolean(b.semantic_cache_enabled),
    max_output_tokens: maxOutputTokens,
  };
  try {
    const saved = await prisma.searchSettings.upsert({
      where: { workspace_id: req.user.workspace_id },
      create: { workspace_id: req.user.workspace_id, ...data },
      update: data,
    });
    await audit.log(req, 'search_settings.update', { type: 'workspace', id: req.user.workspace_id }, data);
    return res.json({ settings: saved });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] updateSearchSettings failed');
  }
}

// ─── Document Processing ────────────────────────────────────────────────────

async function getDocumentProcessing(req, res) {
  try {
    const row = await prisma.documentProcessingConfig.findUnique({ where: { workspace_id: req.user.workspace_id } });
    return res.json({ config: row ? { ...DEFAULT_DOC_PROCESSING, ...row } : { workspace_id: req.user.workspace_id, ...DEFAULT_DOC_PROCESSING } });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] getDocumentProcessing failed');
  }
}

async function updateDocumentProcessing(req, res) {
  const b = req.body || {};
  const strategy = b.chunking_strategy === 'sliding' ? 'sliding' : 'structure';
  const childChunkWords = Number(b.child_chunk_words);
  const chunkOverlapWords = Number(b.chunk_overlap_words);
  const ocrCharThreshold = Number(b.ocr_char_threshold);
  const scannedRatio = Number(b.scanned_page_ratio_threshold);
  if (!Number.isInteger(childChunkWords) || childChunkWords < 40 || childChunkWords > 500 ||
      !Number.isInteger(chunkOverlapWords) || chunkOverlapWords < 0 || chunkOverlapWords >= childChunkWords ||
      !Number.isInteger(ocrCharThreshold) || ocrCharThreshold < 0 || ocrCharThreshold > 500 ||
      !Number.isFinite(scannedRatio) || scannedRatio < 0 || scannedRatio > 1) {
    return res.status(400).json({ error: 'Invalid document processing setting bounds.' });
  }
  const data = {
    chunking_strategy: strategy,
    child_chunk_words: childChunkWords,
    chunk_overlap_words: chunkOverlapWords,
    parent_context_enabled: Boolean(b.parent_context_enabled),
    contextual_retrieval_enabled: Boolean(b.contextual_retrieval_enabled),
    ocr_char_threshold: ocrCharThreshold,
    scanned_page_ratio_threshold: scannedRatio,
    visual_enabled: Boolean(b.visual_enabled),
  };
  try {
    const saved = await prisma.documentProcessingConfig.upsert({
      where: { workspace_id: req.user.workspace_id },
      create: { workspace_id: req.user.workspace_id, ...data },
      update: data,
    });
    await audit.log(req, 'document_processing.update', { type: 'workspace', id: req.user.workspace_id }, data);
    return res.json({ config: saved });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] updateDocumentProcessing failed');
  }
}

// ─── Token Rate Limits ──────────────────────────────────────────────────────

async function listTokenRateLimits(req, res) {
  try {
    const limits = await prisma.tokenRateLimit.findMany({
      where: { workspace_id: req.user.workspace_id },
      orderBy: { name: 'asc' },
    });
    return res.json({ limits });
  } catch (err) {
    return handlePrismaError(res, err, '[admin] listTokenRateLimits failed');
  }
}

async function saveTokenRateLimit(req, res) {
  const b = req.body || {};
  const name = cleanString(b.name, 80);
  const scopeType = b.scope_type === 'role' ? 'role' : 'global';
  const roleId = scopeType === 'role' ? cleanString(b.role_id, 100) : null;
  const maxTokens = Number(b.max_tokens_per_window);
  const maxQueries = Number(b.max_queries_per_window);
  const windowHours = Number(b.window_hours);
  const enabled = b.enabled !== false;
  if (!name || (scopeType === 'role' && !roleId) ||
      !Number.isInteger(maxTokens) || maxTokens < 1000 || maxTokens > 100000000 ||
      !Number.isInteger(maxQueries) || maxQueries < 1 || maxQueries > 1000000 ||
      !Number.isInteger(windowHours) || windowHours < 1 || windowHours > 720) {
    return res.status(400).json({ error: 'Provide valid name, scope, token/query caps, and window hours (1–720).' });
  }
  try {
    if (roleId) {
      const role = await prisma.organizationRole.findFirst({ where: { id: roleId, org_id: req.user.org_id } });
      if (!role) return res.status(400).json({ error: 'Selected role not found in this organization.' });
    }
    const id = req.params.id;
    let saved;
    if (id) {
      const existing = await prisma.tokenRateLimit.findFirst({ where: { id, workspace_id: req.user.workspace_id } });
      if (!existing) return res.status(404).json({ error: 'Rate limit rule not found.' });
      saved = await prisma.tokenRateLimit.update({
        where: { id },
        data: { name, scope_type: scopeType, role_id: roleId, max_tokens_per_window: maxTokens, max_queries_per_window: maxQueries, window_hours: windowHours, enabled },
      });
    } else {
      saved = await prisma.tokenRateLimit.create({
        data: {
          workspace_id: req.user.workspace_id,
          name,
          scope_type: scopeType,
          role_id: roleId,
          max_tokens_per_window: maxTokens,
          max_queries_per_window: maxQueries,
          window_hours: windowHours,
          enabled,
        },
      });
    }
    await audit.log(req, id ? 'token_rate_limit.update' : 'token_rate_limit.create', { type: 'token_rate_limit', id: saved.id });
    return res.status(id ? 200 : 201).json(saved);
  } catch (err) {
    return handlePrismaError(res, err, '[admin] saveTokenRateLimit failed');
  }
}

async function deleteTokenRateLimit(req, res) {
  try {
    const deleted = await prisma.tokenRateLimit.deleteMany({
      where: { id: req.params.id, workspace_id: req.user.workspace_id },
    });
    if (!deleted.count) return res.status(404).json({ error: 'Rate limit rule not found.' });
    await audit.log(req, 'token_rate_limit.delete', { type: 'token_rate_limit', id: req.params.id });
    return res.status(204).end();
  } catch (err) {
    return handlePrismaError(res, err, '[admin] deleteTokenRateLimit failed');
  }
}

module.exports = {
  listQueryHistory,
  exportQueryHistory,
  listWorkspaceApiKeys,
  revokeWorkspaceApiKey,
  listDocumentSets,
  saveDocumentSet,
  deleteDocumentSet,
  listSlackBots,
  saveSlackBot,
  deleteSlackBot,
  listActions,
  saveAction,
  deleteAction,
  getSearchSettings,
  updateSearchSettings,
  getDocumentProcessing,
  updateDocumentProcessing,
  listTokenRateLimits,
  saveTokenRateLimit,
  deleteTokenRateLimit,
};
