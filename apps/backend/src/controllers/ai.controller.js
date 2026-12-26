const axios = require('axios');
const FORM_DATA = require('form-data');
const fs = require('fs/promises');
const path = require('path');
const { createHash, randomUUID, timingSafeEqual } = require('crypto');
const { PrismaClient } = require('@prisma/client');
const audit = require('../utils/audit');
const { logInternalError } = require('../utils/logging');
const { canViewPersonalData, maskPersonalText, maskPersonalPayload } = require('../services/piiMasking');
const { resolveSqlSource, sqlHistoryAuthorization, filterSqlHistory } = require('../services/sqlSourceAuthorization');
const { askSettings, AskSettingsError } = require('../services/askSettings');
const { RECAP_MODEL, buildConversationRecap, isConversationRecap } = require('../services/conversationRecap');
const { workspaceChatIntent, workspaceChatReply, workspaceRoleReply } = require('../services/workspaceConversation');
const { canListOrganizationRoles, listVisibleOrganizationRoles } = require('../services/organizationRoleAccess');
const { resolveForAsk } = require('./teamAssistants.controller');
const { resolveDocumentFolder, lockDocumentFolders } = require('../services/documentFolders');
const { principalSelect, principalFromUser } = require('../services/userPrincipal');
const { filterAnswerHistory } = require('../services/answerHistoryAccess');
const { transitions, matchesDraftBase } = require('../services/documentApproval');
const { currentLease, runDocumentJob } = require('../services/documentIngestQueue');
const {
  documentIndexScopeKey, aclRevisionConditions, queueDocumentIndexOperation, runDocumentIndexOperation,
} = require('../services/documentIndexOperations');
const {
  documentAccessWhere,
  qdrantAccessFilter,
  validateDocumentDepartment,
  validateAllowedRoleIds,
  getAuthorizedDocumentAccess,
  effectiveDocumentRoles,
} = require('../services/documentAuthorization');

// AI service base URL (set via env in Docker; default to localhost for dev)
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
// Allow time for OCR and text indexing on top of the default 10-minute visual cap.
const AI_INGEST_TIMEOUT_MS = 15 * 60 * 1000;
const QDRANT_PUBLISH_TIMEOUT_MS = 2500;
const AI_SERVICE_HEADERS = process.env.AI_SERVICE_API_KEY
  ? { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY }
  : {};
const QDRANT_URL = process.env.QDRANT_URL || 'http://localhost:6333';
async function resolveConversation(req, conversationId, question, projectId, strictScope = false, assistantId = null) {
  if (conversationId != null && (typeof conversationId !== 'string' || !/^[\w-]{1,100}$/.test(conversationId))) {
    return { error: { status: 400, message: 'A valid conversation_id is required' } };
  }
  const owner = { user_id: req.user.user_id };
  if (conversationId) {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: conversationId, ...owner, ...(strictScope && { org_id: req.user.org_id, workspace_id: req.user.workspace_id }) },
      select: { id: true, assistant_id: true },
    });
    return conversation || { error: { status: 404, message: 'Conversation not found' } };
  }
  return prisma.aiConversation.create({
    data: {
      ...owner,
      org_id: req.user.org_id ?? null,
      workspace_id: req.user.workspace_id ?? null,
      title: question.trim().slice(0, 80) || 'New Chat',
      ...(projectId && { project_id: projectId }),
      ...(assistantId && { assistant_id: assistantId }),
    },
    select: { id: true, assistant_id: true },
  });
}

async function touchConversation(req, conversationId, question) {
  const title = question.trim().slice(0, 80);
  await prisma.aiConversation.updateMany({
    where: { id: conversationId, user_id: req.user.user_id },
    data: { updated_at: new Date() },
  });
  if (title) {
    await prisma.aiConversation.updateMany({
      where: { id: conversationId, user_id: req.user.user_id, title: { in: ['New conversation', 'New Chat'] } },
      data: { title },
    });
  }
}

const DOCUMENT_MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  md: 'text/markdown',
  markdown: 'text/markdown',
};
const UPLOAD_STORAGE_DIR = path.resolve(
  process.env.UPLOAD_STORAGE_DIR || path.join(__dirname, '../../uploads')
);
const prisma = new PrismaClient();

async function workspaceChatAnswer(query, user) {
  if (workspaceChatIntent(query) !== 'roles') return workspaceChatReply(query, user);
  if (!canListOrganizationRoles(user)) {
    return 'You do not have permission to view organization roles. Ask a workspace administrator for access.';
  }
  return workspaceRoleReply(await listVisibleOrganizationRoles(prisma, user));
}

function storedDocumentPath(storageKey) {
  if (
    typeof storageKey !== 'string' ||
    path.basename(storageKey) !== storageKey ||
    !/^[0-9a-f-]{36}\.[a-z0-9]+$/i.test(storageKey)
  ) {
    throw new Error('Invalid document storage key');
  }
  return path.join(UPLOAD_STORAGE_DIR, storageKey);
}

// Build the RBAC payload extracted from the verified JWT token.
// The AI service trusts this because it comes from the backend.
function rbacFromReq(req) {
  return {
    org_id       : req.user.org_id,
    workspace_id : req.user.workspace_id,
    department_id: req.user.department_id,
    department_ids: req.user.department_ids || [req.user.department_id],
    role_id      : req.user.role_id,
    allowed_role_ids: [req.user.role_id],
    is_owner     : req.user.is_owner,
  };
}

// --- Health check ---

async function health(req, res) {
  try {
    const resp = await axios.get(`${AI_SERVICE_URL}/health`);
    res.json(resp.data);
  } catch (err) {
    logInternalError('[ai] health check failed', err, 503);
    res.status(503).json({ error: 'AI service unavailable' });
  }
}

function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const SQL_RESULT_ROW_LIMIT = 100;
const DOCUMENT_LIST_WORDS = [
  'access', 'accessible', 'all', 'are', 'available', 'can', 'do', 'doc', 'docs',
  'document', 'documents', 'file', 'files', 'have', 'i', 'list', 'me', 'my',
  'read', 'see', 'show', 'the', 'to', 'view', 'what', 'which',
];

function oneEditDistance(left, right) {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > 1) return 2;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    if (left[index] === right[index]) continue;
    if (left.length === right.length) {
      return left[index] === right[index + 1] && left[index + 1] === right[index] &&
        left.slice(index + 2) === right.slice(index + 2) ? 1 : 2;
    }
    return left.length < right.length
      ? left.slice(index) === right.slice(index + 1) ? 1 : 2
      : left.slice(index + 1) === right.slice(index) ? 1 : 2;
  }
  return Math.abs(left.length - right.length);
}

function preserveWordCase(original, replacement) {
  if (original === original.toUpperCase()) return replacement.toUpperCase();
  if (original[0] === original[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function accessibleDocumentQuery(query) {
  const matches = [...query.matchAll(/[A-Za-z]+/g)];
  const words = [];
  const replacements = [];
  for (const match of matches) {
    const original = match[0];
    const word = original.toLowerCase();
    let corrected = word;
    if (word === 'o' && words.at(-1) === 'access') {
      corrected = 'to';
    } else if (!DOCUMENT_LIST_WORDS.includes(word) && word.length >= 4) {
      const candidates = DOCUMENT_LIST_WORDS.filter((candidate) =>
        candidate.length >= 4 && oneEditDistance(word, candidate) === 1
      );
      if (candidates.length === 1) corrected = candidates[0];
    }
    words.push(corrected);
    if (corrected !== word) {
      replacements.push({
        start: match.index,
        end: match.index + original.length,
        value: preserveWordCase(original, corrected),
      });
    }
  }
  const normalized = words.join(' ');
  const recognized =
    /^(what|which) (?:(?:(?:all )?are(?: all)?|all) )?(?:the )?(docs?|documents?|files?) (can i (access|see|read|view)|(?:do )?i have( access to)?|are (available|accessible)( to me)?)$/.test(normalized) ||
    /^(list|show) (me )?(all )?(my |accessible |available )?(docs?|documents?|files?)$/.test(normalized);
  if (!recognized) return null;

  let interpretedQuestion = query;
  for (const replacement of replacements.reverse()) {
    interpretedQuestion = interpretedQuestion.slice(0, replacement.start) +
      replacement.value + interpretedQuestion.slice(replacement.end);
  }
  return {
    interpretedQuestion: interpretedQuestion === query ? null : interpretedQuestion,
  };
}

function isStructuredSqlResult(result) {
  if (!isJsonObject(result)) return false;
  const { columns, rows, truncated, chart_hint: chartHint, interpreted_question: interpretedQuestion } = result;
  if (
    !Array.isArray(columns) || !columns.every((column) => typeof column === 'string') ||
    !Array.isArray(rows) || rows.length > SQL_RESULT_ROW_LIMIT
    || typeof truncated !== 'boolean' ||
    (interpretedQuestion != null &&
      (typeof interpretedQuestion !== 'string' || !interpretedQuestion.trim() || interpretedQuestion.length > 2000))
  ) return false;

  const columnNames = new Set(columns);
  if (columnNames.size !== columns.length) return false;
  if (!rows.every((row) =>
    isJsonObject(row) &&
    Object.keys(row).length === columns.length &&
    columns.every((column) => Object.hasOwn(row, column))
  )) return false;

  if (chartHint === null) return true;
  return isJsonObject(chartHint) &&
    ['bar', 'line', 'pie'].includes(chartHint.type) &&
    columnNames.has(chartHint.label_column) &&
    columnNames.has(chartHint.value_column) &&
    rows.every((row) => Number.isFinite(row[chartHint.value_column]));
}

function storedSqlResult(value) {
  if (
    !isJsonObject(value) ||
    !isStructuredSqlResult(value) ||
    !Number.isInteger(value.row_count) ||
    value.row_count < 0
  ) return null;
  return {
    columns: value.columns,
    rows: value.rows,
    row_count: value.row_count,
    truncated: value.truncated,
    chart_hint: value.chart_hint,
    ...(typeof value.interpreted_question === 'string' && {
      interpreted_question: value.interpreted_question,
    }),
  };
}

function sanitizeConversationHistory(turns) {
  if (!Array.isArray(turns)) return [];
  return turns
    .slice(-3)
    .map((turn) => {
      if (!isJsonObject(turn) || typeof turn.question !== 'string') return null;
      const question = turn.question.trim().slice(0, 500);
      if (!question) return null;
      const entry = { question };
      if (typeof turn.answer === 'string' && turn.answer.trim()) {
        entry.answer = turn.answer.trim().slice(0, 1000);
      }
      if (typeof turn.sql === 'string' && turn.sql.trim()) {
        entry.sql = turn.sql.trim().slice(0, 500);
      }
      if (typeof turn.error === 'string' && turn.error.trim()) {
        entry.error = turn.error.trim().slice(0, 500);
      }
      return entry;
    })
    .filter(Boolean);
}

function hasMappedRowAccess(source) {
  return source.row_policies.some((policy) =>
    policy.rules.length > 0 && policy.rules.every(({ values }) => values.length > 0) &&
    (source.grants === null || source.grants.some(({ schema_name, table_name }) =>
      schema_name === policy.schema_name && table_name === policy.table_name
    ))
  );
}

async function askSql(req, res) {
  const started = performance.now();
  const {
    question,
    data_source_id: dataSourceId,
    conversation_id: conversationId,
    conversation_history: rawConversationHistory,
  } = req.body || {};
  if (typeof question !== 'string' || !question.trim() ||
      typeof dataSourceId !== 'string' || !dataSourceId.trim()) {
    return res.status(400).json({ error: 'question and data_source_id are required' });
  }

  const { org_id, workspace_id } = req.user;
  if (!org_id || !workspace_id) {
    return res.status(403).json({ error: 'SQL queries require an organization and workspace' });
  }

  let chatReply;
  try {
    chatReply = await workspaceChatAnswer(question, req.user);
  } catch (err) {
    logInternalError('[ai] organization role lookup failed', err);
    return res.status(500).json({ error: 'Could not load organization roles' });
  }
  const sourceId = dataSourceId.trim();
  let source;
  if (!chatReply) {
    try {
      source = await resolveSqlSource(prisma, req.user, sourceId);
    } catch {
      return res.status(500).json({ error: 'Could not read saved data source credentials' });
    }
    if (source.status === 404) return res.status(404).json({ error: 'Data source not found' });
    if (source.status === 403) return res.status(403).json({ error: 'You do not have access to this data source' });
    if (source.status === 409) {
      return res.status(409).json({
        code: source.code,
        error: 'This data source is disabled or needs an authorization policy.',
      });
    }
    if (source.authorization_mode === 'MAPPED_ROW_POLICY' && !hasMappedRowAccess(source)) {
      return res.status(409).json({
        code: 'SQL_ROW_POLICY_REQUIRED',
        error: 'Your account has no table with matching row-policy values for every rule. Ask a data source administrator to review the mappings.',
      });
    }
  }

  let conversation;
  try {
    conversation = await resolveConversation(req, conversationId, question, undefined, Boolean(chatReply));
  } catch (err) {
    logInternalError('[ai] SQL conversation lookup failed', err);
    return res.status(500).json({ error: 'Could not open conversation' });
  }
  if (conversation.error) return res.status(conversation.error.status).json({ error: conversation.error.message });

  let result;
  if (chatReply) {
    result = { sql: null, columns: [], rows: [], row_count: 0, truncated: false, chart_hint: null,
      summary: chatReply, intent: 'meta_or_chat', pipeline: 'chat' };
  } else {
    let conversationHistory = sanitizeConversationHistory(rawConversationHistory);
    if (!conversationHistory.length) {
      try {
        const recentTurns = await prisma.aiAnswerHistory.findMany({
          where: { conversation_id: conversation.id, user_id: req.user.user_id },
          orderBy: { created_at: 'desc' },
          take: 3,
          select: { question: true, answer: true, sql: true, sql_result: true, model: true },
        });
        if (Array.isArray(recentTurns) && recentTurns.length) {
          const visible = await filterSqlHistory(prisma, req.user, recentTurns);
          conversationHistory = sanitizeConversationHistory(visible.reverse());
        }
      } catch {
        // History enrichment is best-effort for SQL follow-ups.
      }
    }

    try {
      const response = await axios.post(`${AI_SERVICE_URL}/sql/ask`, {
        question: question.trim(),
        data_source_id: sourceId,
        tenant: {
          org_id,
          workspace_id,
          department_ids: req.user.department_ids || [req.user.department_id],
          role_id: req.user.role_id,
        },
        source,
        ...(conversationHistory.length > 0 && { conversation_history: conversationHistory }),
      }, { headers: AI_SERVICE_HEADERS, timeout: 120_000 });
      result = response.data;
    } catch (err) {
      const status = err.response?.status;
      const detail = err.response?.data?.detail;
      if (status === 422 && detail?.code === 'NO_AUTHORIZED_TABLE') {
        return res.status(422).json({
          code: 'NO_AUTHORIZED_TABLE',
          error: 'Your question could not be matched to any table or column you have access to. Try asking "What tables do I have access to?" or rephrasing with specific table or entity names.',
        });
      }
      if (status === 502 && detail === 'Generated SQL failed validation') {
        return res.status(422).json({
          code: 'SQL_VALIDATION_FAILED',
          error: req.user.is_owner && source.authorization_mode === 'MAPPED_ROW_POLICY'
            ? 'The generated query did not pass validation. Mapped row policies also apply to Owners. Choose a table with a matching value for every configured row rule.'
            : 'The generated query did not pass security validation. Try rephrasing your question around your authorized tables.',
        });
      }
      if (status === 502 && detail === 'SQL query failed after one retry') {
        return res.status(502).json({
          code: 'SQL_EXECUTION_FAILED',
          error: 'The database query failed to execute. Try rephrasing your question or narrowing the filters.',
        });
      }
      if (status >= 400 && status < 500 && status !== 401) {
        return res.status(status).json({ error: 'SQL query rejected' });
      }
      const timedOut = err.code === 'ECONNABORTED';
      return res.status(timedOut ? 504 : 502).json({
        error: timedOut ? 'SQL query timed out' : 'SQL query service unavailable',
      });
    }
  }

  if (!isStructuredSqlResult(result)) {
    return res.status(502).json({ error: 'SQL query service returned an invalid result' });
  }
  const { sql, row_count } = result;
  const hasSql = typeof sql === 'string' && Boolean(sql.trim());
  const isNonSqlReply = Boolean(result.intent || result.cannot_answer_reason);
  if (!hasSql && !isNonSqlReply) {
    return res.json(result);
  }
  if (hasSql && Number.isInteger(row_count) && row_count >= 0) {
    await audit.log(req, 'sql.query', { type: 'data_source', id: sourceId }, { row_count });
  }
  await audit.log(req, 'search', { type: 'search', id: sourceId }, {
    question: canViewPersonalData(req.user) ? question.trim() : maskPersonalText(question.trim()),
    cited_document_ids: [],
    has_answer: hasSql,
    role_id: req.user.role_id ?? null,
    department_id: req.user.department_id ?? null,
    workspace_id: req.user.workspace_id ?? null,
    latency_ms: 0,
  });

  try {
    const history = await prisma.aiAnswerHistory.create({
      data: {
        request_id: randomUUID(),
        conversation_id: conversation.id,
        user_id: req.user.user_id,
        question: question.trim(),
        answer: typeof result.summary === 'string' ? result.summary : '',
        sql: hasSql ? sql : null,
        sql_result: source ? {
          authorization: sqlHistoryAuthorization(req.user, sourceId, source),
          ...(hasSql && {
            columns: result.columns,
            rows: result.rows,
            row_count: result.row_count,
            truncated: result.truncated,
            chart_hint: result.chart_hint,
          }),
          ...(typeof result.interpreted_question === 'string' && result.interpreted_question.trim() && {
            interpreted_question: result.interpreted_question,
          }),
        } : null,
        org_id,
        workspace_id,
        sources: [],
        model: chatReply ? 'sql-chat' : '',
        has_answer: !result.cannot_answer_reason,
        query_role_id: req.user.role_id,
        query_department_id: req.user.department_id,
        latency_ms: Math.round(performance.now() - started),
      },
      select: { id: true, created_at: true },
    });
    await touchConversation(req, conversation.id, question);
    return res.json({ ...result, history_id: history.id, conversation_id: conversation.id, created_at: history.created_at });
  } catch (err) {
    console.error('[ai] SQL answer history write failed', { code: err.code });
    return res.status(500).json({ error: 'SQL answer could not be saved to history' });
  }
}

async function classifyAskRoute(req, res) {
  const query = req.body?.query;
  const conversationHistory = sanitizeConversationHistory(req.body?.conversation_history);
  if (typeof query !== 'string' || !query.trim() || query.trim().length > 2000) {
    return res.status(400).json({ error: 'A query of 1 to 2000 characters is required' });
  }
  const permissions = new Set(req.user.permissions || []);
  const availableRoutes = [];
  if (req.user.is_owner || permissions.has('documents:search')) availableRoutes.push('documents');
  if (req.user.is_owner || permissions.has('data:query')) availableRoutes.push('sql');
  if (!availableRoutes.length) return res.status(403).json({ error: 'No query source is available' });
  if (availableRoutes.includes('documents') && (isConversationRecap(query) || workspaceChatIntent(query))) {
    return res.json({ route: 'documents' });
  }

  try {
    const response = await axios.post(`${AI_SERVICE_URL}/route/classify`, {
      query: query.trim(),
      available_routes: availableRoutes,
      ...(conversationHistory.length > 0 && { conversation_history: conversationHistory }),
    }, { headers: AI_SERVICE_HEADERS, timeout: 30_000 });
    const route = response.data?.route;
    if (!['documents', 'sql', 'both'].includes(route) ||
        (route === 'both' && availableRoutes.length !== 2) ||
        (route !== 'both' && !availableRoutes.includes(route))) {
      return res.status(502).json({ error: 'AI service returned an unauthorized query route' });
    }
    return res.json({ route });
  } catch (err) {
    logInternalError('[ai] query route classification failed', err, 502);
    return res.status(502).json({ error: 'Could not classify query route' });
  }
}

// --- Ask a question (full RAG pipeline) ---

async function currentAskDocumentAccess(user, documentIds, { requirePersonalData = false } = {}) {
  if (!documentIds.length) return [];

  return prisma.$transaction(async (db) => {
    const record = await db.user.findUnique({ where: { id: user.user_id }, select: principalSelect });
    if (!record?.active) return [];
    const current = principalFromUser(record);
    if ((requirePersonalData && !canViewPersonalData(current)) ||
        current.org_id !== user.org_id || current.workspace_id !== user.workspace_id ||
        (!current.is_owner && (current.role_scope_review_required || !current.permissions.includes('documents:search')))) {
      return [];
    }
    return getAuthorizedDocumentAccess(db, current, documentIds, { includeEdition: true });
  }, { isolationLevel: 'RepeatableRead' });
}

async function relatedDocuments(req, res) {
  try {
    const id = req.params.id;
    const upstream = await axios.post(AI_SERVICE_URL + '/related-documents', {
      document_id: id, token: req.headers['x-ai-token'], rbac: rbacFromReq(req),
    }, { headers: AI_SERVICE_HEADERS, timeout: 15_000 });
    const ids = upstream.data?.document_ids;
    const revisions = upstream.data?.context_document_versions;
    if (!Array.isArray(ids) || ids.length > 6 || !isJsonObject(revisions)) {
      return res.status(502).json({ error: 'Invalid related document response' });
    }
    const live = await currentAskDocumentAccess(req.user, [id, ...ids]);
    const allowed = new Set(live.filter((doc) => revisions[doc.id] === doc.access_version).map((doc) => doc.id));
    if (!allowed.has(id)) return res.status(404).json({ error: 'Document not found' });
    const documents = await prisma.document.findMany({
      where: { id: { in: ids.filter((docId) => allowed.has(docId)) }, ...documentAccessWhere(req.user) },
      select: { id: true, filename: true, file_type: true, access_version: true },
    });
    const mapped = new Map(documents.filter((doc) => revisions[doc.id] === doc.access_version)
      .map(({ id: documentId, filename, file_type }) => [documentId, { id: documentId, filename, file_type }]));
    return res.set('Cache-Control', 'private, no-store').json({
      documents: ids.flatMap((docId) => mapped.has(docId) ? [mapped.get(docId)] : []),
    });
  } catch (error) {
    if (error.response?.status === 404) return res.status(404).json({ error: 'Document not found' });
    logInternalError('[ai] related documents failed', error);
    return res.status(502).json({ error: 'Could not load related documents' });
  }
}

async function extractTable(req, res) {
  const { document_ids: ids, fields } = req.body || {};
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 6 ||
      new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' || !id || id.length > 100) ||
      !Array.isArray(fields) || !fields.length || fields.length > 6 ||
      fields.some((field) => typeof field !== 'string' || !field.trim() || field.trim().length > 80) ||
      new Set(fields.map((field) => field.trim().toLowerCase())).size !== fields.length) {
    return res.status(400).json({ error: 'Choose two to six distinct documents and one to six distinct fields.' });
  }
  try {
    const initial = await currentAskDocumentAccess(req.user, ids);
    if (initial.length !== ids.length) return res.status(404).json({ error: 'A selected document is unavailable' });
    const { data } = await axios.post(AI_SERVICE_URL + '/extract-table', {
      document_ids: ids, fields: fields.map((field) => field.trim()),
      token: req.headers['x-ai-token'], rbac: rbacFromReq(req),
    }, { headers: AI_SERVICE_HEADERS, timeout: 180_000 });
    const current = await currentAskDocumentAccess(req.user, ids);
    const versions = new Map(initial.map((doc) => [doc.id, doc.access_version]));
    if (current.length !== ids.length || current.some((doc) =>
      versions.get(doc.id) !== doc.access_version ||
      data.context_document_versions?.[doc.id] !== doc.access_version
    )) return res.status(409).json({ error: 'Document access or editions changed. Run extraction again.' });
    if (!Array.isArray(data.rows) || data.rows.length !== ids.length ||
        data.rows.some((row, index) => row.document_id !== ids[index] || !isJsonObject(row.cells) ||
          Object.entries(row.cells).some(([column, cell]) =>
            !/^\d+$/.test(column) || Number(column) >= fields.length ||
            typeof cell?.value !== 'string' || cell.source?.document_id !== row.document_id))) {
      return res.status(502).json({ error: 'Invalid extraction response' });
    }
    await audit.log(req, 'document.extract_table', { type: 'search' }, { document_ids: ids, field_count: fields.length });
    return res.set('Cache-Control', 'private, no-store').json({ rows: data.rows });
  } catch (error) {
    if ([404, 409].includes(error.response?.status)) {
      return res.status(error.response.status).json({ error: 'A selected document changed or is unavailable' });
    }
    logInternalError('[ai] extraction failed', error);
    return res.status(502).json({ error: 'Could not extract fields from the selected documents' });
  }
}

async function compareFiles(req, res) {
  const documentIds = req.body?.document_ids;
  const query = req.body?.query;
  if (!Array.isArray(documentIds) || documentIds.length !== 2 ||
      documentIds.some((id) => typeof id !== 'string' || !id || id.length > 100) || new Set(documentIds).size !== 2 ||
      typeof query !== 'string' || !query.trim() || query.length > 2000) {
    return res.status(400).json({ error: 'Choose two documents and provide a comparison question' });
  }
  try {
    const authorized = await currentAskDocumentAccess(req.user, documentIds);
    if (authorized.length !== 2) return res.status(404).json({ error: 'One or both documents are unavailable' });
    let response;
    try {
      response = await axios.post(`${AI_SERVICE_URL}/compare`, {
        query: query.trim(),
        document_ids: documentIds,
        rbac: rbacFromReq(req),
        token: req.headers['x-ai-token'] || '',
        versioned_search: true,
      }, { headers: AI_SERVICE_HEADERS, timeout: 120_000 });
    } catch (err) {
      const status = err.response?.status;
      if (status >= 400 && status < 500 && status !== 401) {
        const detail = err.response.data?.detail;
        return res.status(status).json({
          error: typeof detail === 'string' ? detail : 'The documents could not be compared',
        });
      }
      return res.status(err.code === 'ECONNABORTED' ? 504 : 502).json({ error: 'Comparison service unavailable' });
    }

    const result = response.data;
    const categories = ['shared_points', 'differences', 'conflicting_claims', 'review_pairs'];
    if (!result || categories.some((key) => !Array.isArray(result[key])) ||
        !Array.isArray(result.sources) || !isJsonObject(result.context_document_versions)) {
      return res.status(502).json({ error: 'Comparison service returned an invalid result' });
    }
    const contextVersions = result.context_document_versions;
    if (Object.keys(contextVersions).length !== 2 || documentIds.some((id) =>
      !Number.isInteger(contextVersions[id]) || contextVersions[id] < 1)) {
      return res.status(502).json({ error: 'Comparison service returned invalid authorization metadata' });
    }
    const sourceNumbers = new Set();
    const sources = result.sources.map((source) => {
      if (!source || typeof source !== 'object' || !documentIds.includes(source.document_id) || !Number.isInteger(source.source_num) ||
          typeof source.filename !== 'string' || typeof source.excerpt !== 'string' ||
          !contextVersions[source.document_id]) return null;
      sourceNumbers.add(source.source_num);
      return {
        id: source.id,
        document_id: source.document_id,
        filename: source.filename,
        page: source.page,
        source_num: source.source_num,
        excerpt: source.excerpt,
        type: source.type || 'text',
        ...(source.sheet_name && { sheet_name: source.sheet_name }),
      };
    });
    if (sources.some((source) => source === null)) return res.status(502).json({ error: 'Comparison service cited an unauthorized document' });
    const sourceDocuments = new Map(sources.map(({ source_num, document_id }) => [source_num, document_id]));
    for (const key of categories) {
      if (result[key].some((pair) => !pair || !sourceNumbers.has(pair.left_source) || !sourceNumbers.has(pair.right_source) ||
          sourceDocuments.get(pair.left_source) === sourceDocuments.get(pair.right_source))) {
        return res.status(502).json({ error: 'Comparison service returned an unresolved citation' });
      }
    }
    const current = new Map(authorized.map(({ id, access_version, version_number }) => [id, { access_version, version_number }]));
    const finalAccess = await currentAskDocumentAccess(req.user, documentIds, {
      requirePersonalData: canViewPersonalData(req.user),
    });
    if (finalAccess.length !== 2 || documentIds.some((id) =>
      finalAccess.find((document) => document.id === id)?.access_version !== contextVersions[id])) {
      return res.status(409).json({ error: 'Document access changed during comparison. Run it again.' });
    }
    for (const source of sources) {
      const edition = current.get(source.document_id)?.version_number;
      if (edition) source.version_number = edition;
    }
    await audit.log(req, 'search', { type: 'document_comparison', id: documentIds.join(',') }, {
      question: canViewPersonalData(req.user) ? query.trim() : maskPersonalText(query.trim()),
      cited_document_ids: documentIds, has_answer: sources.length > 0,
      role_id: req.user.role_id ?? null,
      department_id: req.user.department_id ?? null,
      workspace_id: req.user.workspace_id ?? null,
      latency_ms: 0,
    });
    return res.json({ ...result, sources });
  } catch (err) {
    logInternalError('[ai] document comparison failed', err);
    return res.status(500).json({ error: 'Could not compare documents' });
  }
}

async function ask(req, res) {
  const started = performance.now();
  let auditEntry;
  let placeholderHistory = null;
  let historyFinalized = false;
  const dropPlaceholder = async () => {
    if (placeholderHistory && !historyFinalized && typeof prisma.aiAnswerHistory.delete === 'function') {
      const id = placeholderHistory.id;
      placeholderHistory = null;
      await prisma.aiAnswerHistory.delete({ where: { id } }).catch(() => {});
    }
  };
  const streaming = req.get?.('accept') === 'text/event-stream';
  const redactPersonalData = !canViewPersonalData(req.user);
  const controller = new AbortController();
  // Keep generating and saving the answer even if the client switches chats mid-stream.
  const send = (kind, data) => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) {
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    }
    res.write('event: ' + kind + '\ndata: ' + JSON.stringify(data) + '\n\n');
  };
  const fail = (status, error) => {
    if (!res.headersSent) return res.status(status).json({ error });
    if (res.locals) res.locals.metricsStatus = status;
    send('error', error);
    res.end();
  };
  let failureMessage = 'Failed to start search';
  try {
    const rbac = { ...rbacFromReq(req), user_id: req.user.user_id };
    const requestId = req.body.request_id;
    if (typeof requestId !== 'string' || !/^[\w-]{1,100}$/.test(requestId)) {
      return res.status(400).json({ error: 'A valid request_id is required' });
    }
    if (typeof req.body.query !== 'string' || !req.body.query.trim() || req.body.query.trim().length > 2000) {
      return res.status(400).json({ error: 'Enter a question of up to 2,000 characters.' });
    }

    const trimmedQuery = req.body.query.trim();
    const documentListIntent = accessibleDocumentQuery(trimmedQuery);
    const isDocListQuery = req.body.verify_claim !== true && Boolean(documentListIntent);
    const recap = !req.publicApiKeyId && req.body.verify_claim !== true && isConversationRecap(req.body.query);
    const smallTalk = !req.body.verify_claim && await workspaceChatAnswer(req.body.query, req.user);
    const configuration = recap || smallTalk || isDocListQuery || req.publicApiKeyId
      ? null
      : await askSettings(prisma, req);
    const assistantId = req.body.assistant_id ?? configuration?.assistantId;

    const research = req.body.research === true && req.body.verify_claim !== true;
    const url = AI_SERVICE_URL + (research ? '/research' : '/ask');
    let assistant;
    let assistantDocumentIds;
    if (!recap && !smallTalk && !isDocListQuery && assistantId != null) {
      if (typeof assistantId !== 'string' || !/^[\w-]{1,100}$/.test(assistantId)) {
        return res.status(400).json({ error: 'A valid assistant is required.' });
      }
      assistant = await resolveForAsk(prisma, req.user, assistantId);
      if (!assistant?.sources.length) {
        return res.status(404).json({ error: 'Assistant or its authorized documents are unavailable.' });
      }
      assistantDocumentIds = new Set(assistant.sources.map(({ document_id }) => document_id));
    }
    const savedQuestion = redactPersonalData ? maskPersonalText(req.body.query) : req.body.query;
    const conversation = await resolveConversation(req, req.body.conversation_id, savedQuestion, configuration?.projectId, recap, assistantId ?? null);
    if (conversation.error) return res.status(conversation.error.status).json({ error: conversation.error.message });
    if (conversation.assistant_id && conversation.assistant_id !== assistantId) {
      assistant = await resolveForAsk(prisma, req.user, conversation.assistant_id);
      if (!assistant?.sources.length) {
        return res.status(409).json({ error: 'This assistant or its authorized documents are no longer available. The chat is read-only.' });
      }
      assistantDocumentIds = new Set(assistant.sources.map(({ document_id }) => document_id));
    }

    // Fast paths for greetings and accessible-document metadata queries so
    // Internal Search doesn't burn time returning NOT_FOUND from Qdrant.
    if (recap || smallTalk || isDocListQuery) {
      let answerText = '';
      let contextVersions;
      if (recap) {
        if (streaming) send('progress', 'recapping');
        failureMessage = 'Could not summarize this chat.';
        const summarize = async (transcript) => {
          try {
            const { data } = await axios.post(AI_SERVICE_URL + '/conversation/recap', transcript, {
              headers: AI_SERVICE_HEADERS, signal: controller.signal,
            });
            if (typeof data?.answer !== 'string' || !data.answer.trim() || data.answer.trim().toUpperCase() === 'NOT_FOUND') {
              throw new Error('Empty recap');
            }
            return data.answer;
          } catch (error) {
            logInternalError('[ai] chat recap generation failed', error, error.response?.status);
            throw new AskSettingsError(503, 'RECAP_UNAVAILABLE', 'The local model could not summarize this chat. Please retry.');
          }
        };
        const result = await buildConversationRecap(prisma, req.user, conversation.id, currentAskDocumentAccess,
          summarize, { mask: redactPersonalData, signal: controller.signal });
        controller.signal.throwIfAborted();
        answerText = result.answer;
        contextVersions = result.contextVersions;
        const ids = Object.keys(contextVersions);
        const active = await currentAskDocumentAccess(req.user, ids, { requirePersonalData: !redactPersonalData });
        if (active.length !== ids.length || active.some(({ id, access_version }) => contextVersions[id] !== access_version)) {
          return fail(409, 'Document access changed while summarizing this chat. Please retry.');
        }
      } else if (smallTalk) {
        answerText = smallTalk;
      } else {
        const docs = await prisma.document.findMany({
          where: { ...documentAccessWhere(req.user), status: 'Indexed' },
          select: {
            id: true,
            access_version: true,
            filename: true,
            version_number: true,
            department: { select: { name: true } },
          },
          orderBy: [{ department: { name: 'asc' } }, { filename: 'asc' }],
          take: 100,
        });
        contextVersions = Object.fromEntries(docs.map(({ id, access_version }) => [id, access_version]));
        if (!docs.length) {
          answerText = 'You do not currently have access to any indexed documents.';
        } else {
          const lines = docs.map(
            (doc) => `- ${doc.filename}${doc.department?.name ? ` (${doc.department.name})` : ''} · v${doc.version_number || 1}`
          );
          const suffix = docs.length === 100 ? '\n\n(Showing the first 100 accessible documents.)' : '';
          answerText = `You currently have access to **${docs.length}** indexed ${docs.length === 1 ? 'document' : 'documents'}:\n\n${lines.join('\n')}${suffix}`;
        }
      }
      const latency = Math.round(performance.now() - started);
      const saved = await prisma.aiAnswerHistory.create({
        data: {
          request_id: requestId,
          org_id: req.user.org_id,
          workspace_id: req.user.workspace_id,
          user_id: req.user.user_id,
          conversation_id: conversation.id,
          question: savedQuestion,
          answer: answerText,
          sources: [],
          has_answer: true,
          model: recap ? RECAP_MODEL : 'system',
          ...(contextVersions && { context_document_versions: contextVersions }),
          query_role_id: req.user.role_id,
          query_department_id: req.user.department_id,
          latency_ms: latency,
        },
        select: { id: true },
      });
      if (recap) await touchConversation(req, conversation.id, savedQuestion);
      auditEntry = {
        question: savedQuestion,
        ...(req.publicApiKeyId && { public_api_key_id: req.publicApiKeyId }),
        cited_document_ids: [],
        has_answer: true,
        role_id: req.user.role_id ?? null,
        department_id: req.user.department_id ?? null,
        workspace_id: req.user.workspace_id ?? null,
        latency_ms: Math.round(performance.now() - started),
      };
      const payload = {
        answer: answerText,
        sources: [],
        has_answer: true,
        pipeline: recap ? 'conversation' : smallTalk ? 'chat' : 'metadata',
        model: recap ? RECAP_MODEL : 'system',
        ...(documentListIntent?.interpretedQuestion && {
          interpreted_question: documentListIntent.interpretedQuestion,
        }),
        ...(recap && { latency_ms: latency }),
        history_id: saved.id,
        conversation_id: conversation.id,
        conversation_title: conversation.title,
      };
      if (streaming) {
        send('token', answerText);
        send('citations', payload);
        res.end();
        return;
      }
      return res.json(payload);
    }
    if (typeof req.body.query === 'string') {
      auditEntry = {
        question: savedQuestion,
        ...(req.publicApiKeyId && { public_api_key_id: req.publicApiKeyId }),
        cited_document_ids: [],
        has_answer: false,
      };
    }

    if (!streaming) {
      await prisma.aiRequestProgress.deleteMany({
        where: { created_at: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
      });
      await prisma.aiRequestProgress.create({
        data: { request_id: requestId, user_id: req.user.user_id, stage: 'Starting your search' },
      });
    }

    const modelStartedAt = performance.now();
    const payload = {
      query: configuration?.query ?? req.body.query,
      ...(configuration?.model?.legacy
        ? { model: configuration.model.legacy }
        : req.user.chat_model && !configuration?.model?.wire ? { model: req.user.chat_model } : {}),
      ...(configuration && {
        thinking: configuration.thinking,
        ...(configuration.instructions && { personal_instructions: configuration.instructions }),
        ...(configuration.model?.wire && { provider: configuration.model.wire }),
        ...(configuration.fallback && { fallback_provider: configuration.fallback }),
        ...(configuration.scope && { source_document_ids: configuration.scope }),
      }),
      stream: streaming,
      rbac,
      token: req.headers['x-ai-token'] || '',
      request_id: requestId,
      versioned_search: true,
      verify_claim: req.body.verify_claim === true,
      ...(redactPersonalData && { redact_personal_data: true }),
    };
    if (assistant) {
      payload.assistant = {
        instructions: assistant.instructions, model: assistant.model, document_ids: [...assistantDocumentIds],
      };
    }
    const scopedDocuments = configuration?.scope && new Set(configuration.scope);
    const contextWithinScope = (ids) => ids.every((id) =>
      (!assistantDocumentIds || assistantDocumentIds.has(id)) && (!scopedDocuments || scopedDocuments.has(id)));

    if (typeof prisma.aiAnswerHistory.update === 'function') {
      try {
        placeholderHistory = await prisma.aiAnswerHistory.create({
          data: {
            request_id: requestId,
            conversation_id: conversation.id,
            user_id: req.user.user_id,
            question: savedQuestion,
            answer: '',
            sources: [],
            unsupported_sentences: [],
            model: 'generating',
            has_answer: false,
            query_role_id: req.user.role_id,
            query_department_id: req.user.department_id,
            latency_ms: 0,
            conflict: false,
            org_id: req.user.org_id ?? null,
            workspace_id: req.user.workspace_id ?? null,
          },
          select: { id: true, created_at: true },
        });
        await touchConversation(req, conversation.id, savedQuestion);
      } catch {
        placeholderHistory = null;
      }
    }

    failureMessage = 'Failed to reach AI service';
    const resp = await axios.post(url, payload, {
      ...(streaming && { responseType: 'stream', signal: controller.signal }),
      headers: {
        'Content-Type': 'application/json',
        ...AI_SERVICE_HEADERS,
      },
    });

    if (streaming) {
      let versions;
      let completed;
      let buffer = '';
      resp.data.setEncoding('utf8');
      for await (const fragment of resp.data) {
        buffer += fragment;
        let tokens = '';
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const [event, body] = buffer.slice(0, end).split('\n');
          buffer = buffer.slice(end + 2);
          const data = JSON.parse(body.slice(6));
          if (event === 'event: progress') send('progress', data);
          if (event === 'event: error') return fail(502, 'Document search failed. Please retry.');
          if (event === 'event: context') {
            if (!isJsonObject(data) ||
                !Object.keys(data).length || Object.keys(data).length > 100 ||
                Object.values(data).some((v) => !Number.isInteger(v) || v < 1) ||
                !contextWithinScope(Object.keys(data))) {
              return fail(502, 'Invalid document authorization metadata.');
            }
            versions = data;
          }
          if (event === 'event: token') {
            if (!versions || typeof data !== 'string') {
              return fail(502, 'Missing document authorization.');
            }
            tokens += data;
          }
          if (event === 'event: citations') completed = data;
        }
        // Coalesce queued tokens and check the current principal before each release.
        if (tokens && !redactPersonalData) {
          if (versions) {
            const ids = Object.keys(versions);
            const active = await currentAskDocumentAccess(req.user, ids, { requirePersonalData: true });
            if (active.length !== ids.length || active.some((doc) => versions[doc.id] !== doc.access_version)) {
              return fail(409, 'Document access changed. Please try again.');
            }
          }
          send('token', tokens);
        }
      }
      if (!completed) return fail(502, 'The answer stream ended early.');
      resp.data = completed;
    }

    const modelLatencyMs = Math.round(performance.now() - modelStartedAt);
    const modelConfigKey = typeof resp.data.model_config_key === 'string' &&
      /^[a-f0-9]{64}$/.test(resp.data.model_config_key) && !resp.data.cache_hit
      ? resp.data.model_config_key : null;
    if (redactPersonalData) resp.data = maskPersonalPayload(resp.data);
    // Transform the AI service's citation shape to match the frontend contract
    const sources = resp.data.sources.map((s) => ({
      id: s.id,
      document_id: s.document_id,
      filename: s.filename,
      page: s.page,
      source_num: s.source_num ?? null,
      ...(Number.isInteger(s.version_num) && { version_num: s.version_num }),
      ...(s.sheet_name && { sheet_name: s.sheet_name }),
      ...(s.cell_range && { cell_range: s.cell_range }),
      ...(Array.isArray(s.coordinates) && s.coordinates.length === 4 && { coordinates: s.coordinates }),
      excerpt: s.excerpt,
      ...(redactPersonalData && { pii_masked: true }),
      type: s.type || 'text',
    }));
    const citedDocumentIds = [...new Set(sources.map((source) => source.document_id))];
    const contextVersions = resp.data.context_document_versions;
    if (
      !isJsonObject(contextVersions) ||
      Object.keys(contextVersions).length > 100 ||
      !contextWithinScope(Object.keys(contextVersions)) ||
      Object.entries(contextVersions).some(
        ([id, version]) => !id || !Number.isInteger(version) || version < 1
      )
    ) {
      return fail(502, 'AI service returned invalid document authorization metadata');
    }
    const contextDocumentIds = Object.keys(contextVersions);
    if (citedDocumentIds.some((id) => !contextDocumentIds.includes(id))) {
      return fail(502, 'AI service cited a document outside the authorized context');
    }
    failureMessage = 'Could not verify document access before releasing the answer';
    const authorizedDocuments = await currentAskDocumentAccess(req.user, contextDocumentIds, {
      requirePersonalData: !redactPersonalData,
    });
    const authorizedVersions = new Map(
      authorizedDocuments.map((document) => [document.id, document.access_version])
    );
    if (contextDocumentIds.some((id) => authorizedVersions.get(id) !== contextVersions[id])) {
      await dropPlaceholder();
      return fail(409, 'Document access changed while the search was running. Please try again.');
    }
    const editionNumbers = new Map(authorizedDocuments.map(({ id, version_number }) => [id, version_number]));
    for (const source of sources) {
      const edition = editionNumbers.get(source.document_id);
      if (edition) source.version_number = edition;
    }
    const sourceDocumentCount = new Set(sources.map((source) => source.filename)).size;
    const conflict = resp.data.conflict === true;
    const claimStatus = ['supported', 'contradicted', 'not_found'].includes(resp.data.claim_status)
      ? resp.data.claim_status : undefined;
    const unsupportedSentences = Array.isArray(resp.data.unsupported_sentences)
      ? resp.data.unsupported_sentences.filter((sentence) => typeof sentence === 'string') : [];
    const answerSummary = conflict ? 'The cited versions disagree on the answer.'
      : sources.length
      ? `This answer is based on ${sources.length} cited passage${sources.length === 1 ? '' : 's'} from ${sourceDocumentCount} document${sourceDocumentCount === 1 ? '' : 's'}.`
      : resp.data.unsupported_reason === 'historical_evidence_unavailable'
      ? 'No retained, accessible edition supplied enough evidence for that date.'
      : resp.data.unsupported_reason === 'model_returned_not_found'
      ? 'The model did not find an explicit answer in the retrieved passages.'
      : 'No matching passages were found in the documents available to you. Check that the document finished indexing and that you have access.';
    failureMessage = 'Answer was generated but could not be saved to history';
    const finalHistoryData = {
      answer: resp.data.answer,
      sources,
      unsupported_sentences: unsupportedSentences,
      ...(configuration && { context_document_versions: contextVersions }),
      model: resp.data.model,
      ...(modelConfigKey && { model_config_key: modelConfigKey, model_latency_ms: modelLatencyMs }),
      has_answer: resp.data.has_answer,
      query_role_id: req.user.role_id,
      query_department_id: req.user.department_id,
      latency_ms: Math.round(performance.now() - started),
      conflict,
      org_id: req.user.org_id ?? null,
      workspace_id: req.user.workspace_id ?? null,
    };
    const historyEntry = placeholderHistory
      ? await prisma.aiAnswerHistory.update({
          where: { id: placeholderHistory.id },
          data: finalHistoryData,
          select: { id: true, created_at: true },
        })
      : await prisma.aiAnswerHistory.create({
          data: {
            request_id: requestId,
            conversation_id: conversation.id,
            user_id: req.user.user_id,
            question: savedQuestion,
            ...finalHistoryData,
          },
          select: { id: true, created_at: true },
        });
    historyFinalized = true;
    await touchConversation(req, conversation.id, savedQuestion);

    const result = {
      history_id: historyEntry.id,
      conversation_id: conversation.id,
      created_at: historyEntry.created_at,
      answer: resp.data.answer,
      sources,
      model: resp.data.model,
      ...(configuration && { latency_ms: modelLatencyMs }),
      has_answer: resp.data.has_answer,
      unsupported_sentences: unsupportedSentences,
      ...(resp.data.unsupported_reason && { unsupported_reason: resp.data.unsupported_reason }),
      ...(typeof resp.data.interpreted_question === 'string' && resp.data.interpreted_question.trim() &&
        resp.data.interpreted_question.length <= 2000 && {
          interpreted_question: resp.data.interpreted_question,
        }),
      ...(conflict && { conflict }),
      ...(claimStatus && { claim_status: claimStatus }),
      answer_summary: [answerSummary, resp.data.research_coverage].filter(Boolean).join(' '),
    };
    if (req.refreshPublicApiAuthorization && !await req.refreshPublicApiAuthorization()) {
      return fail(401, 'API key expired or was revoked during the request');
    }
    if (streaming) {
      send('citations', result);
      res.end();
    } else {
      res.json(result);
    }
    if (auditEntry) {
      auditEntry.cited_document_ids = citedDocumentIds;
      auditEntry.has_answer = resp.data.has_answer === true;
      auditEntry.role_id = req.user.role_id ?? null;
      auditEntry.department_id = req.user.department_id ?? null;
      auditEntry.workspace_id = req.user.workspace_id ?? null;
      auditEntry.latency_ms = Math.round(performance.now() - started);
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    if (err instanceof AskSettingsError) {
      if (res.headersSent) return fail(err.status, err.message);
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    logInternalError('[ai] /ask failed', err, err.response?.status);
    if (err.response) {
      const responseData = err.response.data;
      const { status } = err.response;
      const modelSetupError = status === 503 && typeof responseData?.detail === 'string' &&
        responseData.detail.startsWith('Ollama model');
      const errorMessage = ((status >= 400 && status < 500) || modelSetupError) &&
        typeof responseData?.detail === 'string'
        ? responseData.detail
        : failureMessage;
      fail(status, errorMessage);
    } else {
      fail(500, failureMessage);
    }
  } finally {
    await dropPlaceholder();
    if (auditEntry) {
      await audit.log(req, 'search', { type: 'search', id: req.body.request_id }, auditEntry);
    }
  }
}

async function authorizeDocumentContext(req, res) {
  const documentIds = req.body?.document_ids;
  if (
    !Array.isArray(documentIds) ||
    documentIds.length > 100 ||
    documentIds.some((id) => typeof id !== 'string' || !id) ||
    new Set(documentIds).size !== documentIds.length
  ) {
    return res.status(400).json({ error: 'document_ids must be a unique list of up to 100 document IDs' });
  }
  try {
    const documents = await getAuthorizedDocumentAccess(prisma, req.user, documentIds);
    if (documents.length < documentIds.length && hasIngestionServiceKey(req)) {
      await audit.log(req, 'retrieval.denied', { type: 'search' }, {
        status: 'denied', denied_count: documentIds.length - documents.length,
      });
    }
    return res.json({
      documents: Object.fromEntries(documents.map(({ id, access_version }) => [id, access_version])),
    });
  } catch (err) {
    logInternalError('[ai] document context authorization failed', err);
    return res.status(500).json({ error: 'Could not authorize document context' });
  }
}

function hasIngestionServiceKey(req) {
  const expected = Buffer.from(AI_SERVICE_HEADERS['x-ekip-service-key'] || '');
  const supplied = Buffer.from(req.get('x-ekip-service-key') || '');
  return expected.length >= 32 && supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function documentIndexScope(req, res) {
  if (!hasIngestionServiceKey(req)) return res.status(401).json({ error: 'Invalid service key' });
  const includeGrants = req.query?.selected === '1';
  try {
    const documents = await prisma.document.findMany({
      where: documentAccessWhere(req.user),
      orderBy: { id: 'asc' },
      select: {
        id: true, filename: true, index_version: true, access_version: true, version_number: true, created_at: true,
        status: true, review_by: true, verified_version: true,
        versions: {
          orderBy: { number: 'desc' }, take: 1, select: { id: true, supersedes_id: true, published_at: true },
        },
        ...(includeGrants && {
          department_id: true,
          inherits_folder_permissions: true,
          allowed_roles: { select: { role_id: true } },
          folder: { select: { allowed_roles: { select: { role_id: true } } } },
        }),
      },
    });
    const legacy = documents.filter((document) => !document.index_version);
    const versioned = documents.filter((document) => document.index_version);
    // Versions are globally unique. Group exclusions instead of adding one Qdrant clause per file.
    const exclude = [];
    if (legacy.length) {
      const ids = legacy.map(({ id }) => id);
      exclude.push({
        must: [{ key: 'document_id', match: { any: ids } }],
        must_not: [{ key: 'index_version', match: { any: ids } }, { is_empty: { key: 'index_version' } }],
      });
    }
    if (versioned.length) {
      exclude.push({
        must: [{ key: 'document_id', match: { any: versioned.map(({ id }) => id) } }],
        must_not: [{ key: 'index_version', match: { any: versioned.map(({ index_version }) => index_version) } }],
      });
    }
    const docByEdition = new Map(documents.flatMap(({ id, versions }) =>
      versions.length ? [[versions[0].id, id]] : []
    ));
    const supersession = Object.fromEntries(documents.flatMap(({ id, versions }) => {
      const target = docByEdition.get(versions[0]?.supersedes_id);
      return target ? [[id, target]] : [];
    }));
    return res.set('Cache-Control', 'no-store').json({
      exclude,
      revisions: Object.fromEntries(documents.map(({ id, access_version }) => [id, access_version])),
      editions: Object.fromEntries(documents.map(({ id, version_number }) => [id, version_number])),
      filenames: Object.fromEntries(documents.map(({ id, filename }) => [id, filename])),
      verified_until: Object.fromEntries(documents.flatMap((doc) =>
        doc.status === 'Indexed' && doc.verified_version === doc.version_number && doc.review_by > new Date()
          ? [[doc.id, doc.review_by.toISOString()]] : []
      )),
      created_at: Object.fromEntries(documents.map(({ id, created_at }) => [id, created_at?.toISOString?.() ?? null])),
      published_at: Object.fromEntries(documents.flatMap(({ id, versions }) =>
        versions[0]?.published_at ? [[id, versions[0].published_at.toISOString()]] : [])),
      supersession,
      ...(includeGrants && {
        grants: Object.fromEntries(documents.map((document) => [document.id, {
          department_id: document.department_id,
          role_ids: effectiveDocumentRoles(document),
        }])),
      }),
    });
  } catch (err) {
    logInternalError('[ai] document index scope failed', err);
    return res.status(500).json({ error: 'Could not read active document versions' });
  }
}

async function listAnswerHistory(req, res) {
  try {
    const { user_id, org_id, workspace_id, permissions, is_owner } = req.user;
    const conversationId = req.query.conversation_id;
    if (conversationId != null && (typeof conversationId !== 'string' || !/^[\w-]{1,100}$/.test(conversationId))) {
      return res.status(400).json({ error: 'A valid conversation_id is required' });
    }
    if (conversationId) {
      const conversation = await prisma.aiConversation.findFirst({
        where: { id: conversationId, user_id }, select: { id: true },
      });
      if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
    }
    const answerScopes = [];
    if (is_owner || permissions.includes('documents:search')) {
      answerScopes.push({ sql: null });
    }
    if (org_id && workspace_id && (is_owner || permissions.includes('data:query'))) {
      answerScopes.push({ sql: { not: null }, org_id, workspace_id },
        { sql: null, model: { in: ['sql-chat', ''] }, org_id, workspace_id });
    }
    const storedEntries = await prisma.aiAnswerHistory.findMany({
      where: { user_id, ...(conversationId && { conversation_id: conversationId }), OR: answerScopes },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    const entries = await filterSqlHistory(prisma, req.user, storedEntries);
    const { visibleEntries, documentsById } = await filterAnswerHistory(prisma, req.user, entries);
    res.json({
      entries: visibleEntries.reverse().map((entry) => {
        const sources = Array.isArray(entry.sources) ? entry.sources : [];
        const documentCount = new Set(sources.map((source) => source.filename)).size;
        const conflict = !entry.has_answer && sources.length > 0;
        const isStaleGenerating = entry.model === 'generating' &&
          Date.now() - new Date(entry.created_at).getTime() > 3 * 60 * 1000;
        const result = isStaleGenerating
          ? { error: 'Generation was interrupted. Please retry.', model: 'failed', has_answer: false }
          : {
          answer: entry.answer,
          sources: canViewPersonalData(req.user) ? sources : sources.map((source) => ({ ...source, pii_masked: true })),
          model: entry.model,
          ...(entry.model === RECAP_MODEL && { pipeline: 'conversation' }),
          ...(entry.model === 'system' && { pipeline: workspaceChatIntent(entry.question) ? 'chat' : 'metadata' }),
          ...(entry.model === 'sql-chat' && { pipeline: 'chat' }),
          ...(typeof entry.sql_result?.interpreted_question === 'string' &&
            entry.sql_result.interpreted_question.trim() && {
            interpreted_question: entry.sql_result.interpreted_question,
          }),
          ...(entry.web_sources && { web_sources: entry.web_sources }),
          ...(entry.latency_ms != null && { latency_ms: entry.latency_ms }),
          has_answer: entry.has_answer,
          ...(entry.unsupported_sentences?.length && { unsupported_sentences: entry.unsupported_sentences }),
          ...(entry.verified_at && entry.review_by && {
            verification: {
              status: entry.review_by > new Date() && sources.every(({ document_id, version_number }) =>
                !version_number || version_number === documentsById.get(document_id)?.version_number
              ) ? 'verified' : 'expired',
              verified_at: entry.verified_at, review_by: entry.review_by,
            },
          }),
          ...(entry.sql ? {
            sql: entry.sql,
            summary: entry.answer,
            ...storedSqlResult(entry.sql_result),
          } : {
            ...(conflict && { conflict }),
            answer_summary: [RECAP_MODEL, 'system', 'sql-chat'].includes(entry.model) ? ''
              : conflict ? 'The cited versions disagree on the answer.'
              : sources.length
              ? `This answer is based on ${sources.length} cited passage${sources.length === 1 ? '' : 's'} from ${documentCount} document${documentCount === 1 ? '' : 's'}.`
              : 'No supporting passages were found in the documents available to you.',
          }),
        };
        return {
          id: entry.id,
          query: entry.question,
          created_at: entry.created_at,
          rating: entry.rating,
          result,
        };
      }),
    });
  } catch (err) {
    logInternalError('[ai] answer history lookup failed', err);
    res.status(500).json({ error: 'Failed to load question history' });
  }
}

// Remove every saved question/answer pair for the authenticated user.
async function clearAnswerHistory(req, res) {
  try {
    const result = await prisma.aiAnswerHistory.deleteMany({
      where: { user_id: req.user.user_id },
    });
    res.json({ deleted: result.count });
  } catch (err) {
    logInternalError('[ai] answer history clear failed', err);
    res.status(500).json({ error: 'Failed to clear question history' });
  }
}

async function updateAskProgress(req, res) {
  const { request_id: requestId, stage } = req.body;
  if (typeof requestId !== 'string' || typeof stage !== 'string' || stage.length > 120) {
    return res.status(400).json({ error: 'A valid request_id and stage are required' });
  }

  try {
    const result = await prisma.aiRequestProgress.updateMany({
      where: { request_id: requestId, user_id: req.user.user_id },
      data: { stage },
    });
    if (!result.count) {
      return res.status(404).json({ error: 'Search request not found' });
    }
    res.json({ updated: true });
  } catch (err) {
    logInternalError('[ai] search progress update failed', err);
    res.status(500).json({ error: 'Failed to update search progress' });
  }
}

async function getAskProgress(req, res) {
  try {
    const progress = await prisma.aiRequestProgress.findFirst({
      where: {
        request_id: req.params.requestId,
        user_id: req.user.user_id,
      },
      select: { stage: true },
    });
    res.json({ stage: progress?.stage || 'Starting your search' });
  } catch (err) {
    logInternalError('[ai] search progress lookup failed', err);
    res.status(500).json({ error: 'Failed to load search progress' });
  }
}

// --- Ingest a document ---

function documentFailureStage(err) {
  if (err.code === 'ECONNABORTED') return 'Processing timed out';
  const detail = err.response?.data?.detail;
  if (
    err.config?.url === `${AI_SERVICE_URL}/ingest`
    && [413, 422, 502].includes(err.response?.status)
    && typeof detail === 'string'
  ) {
    return detail;
  }
  return 'Processing failed';
}

function sourceHash(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function removeDocumentSource(storageKey) {
  if (!storageKey) return;
  try {
    await fs.unlink(storedDocumentPath(storageKey));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function activeSourceHash(document) {
  if (!document.storage_key) return null;
  const sourcePath = storedDocumentPath(document.storage_key);
  try {
    if (document.content_sha256) {
      await fs.access(sourcePath);
      return document.content_sha256;
    }
    return sourceHash(await fs.readFile(sourcePath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function enqueueReindex(db, document, accessWhere, stage, replacement = {}, roleIdsToReplace) {
  const claimed = await db.document.updateMany({
    where: {
      id: document.id,
      ...accessWhere,
      status: { not: 'Processing' },
      index_version: document.index_version,
      access_version: document.access_version,
    },
    data: {
      status: 'Processing',
      stage,
      progress: 5,
      ...(roleIdsToReplace && {
        access_version: { increment: 1 },
        inherits_folder_permissions: false,
      }),
    },
  });
  if (!claimed.count) return false;

  const job = {
    status: 'Queued',
    attempts: 0,
    available_at: new Date(),
    lease_id: null,
    lease_expires_at: null,
    previous_status: document.status,
    previous_progress: document.progress,
    ...replacement,
  };
  await db.documentIngestJob.upsert({
    where: { document_id: document.id },
    create: { document_id: document.id, ...job },
    update: job,
  });
  if (roleIdsToReplace) await replaceDocumentRoles(db, document.id, roleIdsToReplace);
  return true;
}

// Shared by normal uploads and Google Drive imports.
// Returns { status, body } so each caller decides how to reply.
async function ingestDocument({
  user,
  auditRequest = { user },
  buffer,
  filename: rawFilename,
  allowedRoleIds,
  departmentId,
  folderPath,
  existingDocumentId,
  replaceDocumentId,
  createOnly = false,
  canvasPage,
  requireReview = false,
  approval,
  sourceAcl,
  sourceKind = null,
  sourceConnectorId = null,
  sourceName = null,
}) {
  const department = await validateDocumentDepartment(prisma, user, departmentId);
  if (department.error) {
    return { status: department.status, body: { error: department.error } };
  }
  const targetDepartmentId = department.departmentId;
  if (replaceDocumentId !== undefined &&
      (typeof replaceDocumentId !== 'string' ||
       !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(replaceDocumentId))) {
    return { status: 400, body: { error: 'replace_document_id must be a document ID' } };
  }
  const access = await validateAllowedRoleIds(
    prisma,
    allowedRoleIds,
    user,
    targetDepartmentId
  );
  if (access.error) return { status: 400, body: { error: access.error } };
  const filename = path.basename(String(rawFilename).replace(/\\/g, '/'));
  const extension = path.extname(filename).toLowerCase();
  const fileType = extension.slice(1);
  if (!['.pdf', '.docx', '.xlsx', '.csv', '.txt', '.pptx', '.md', '.markdown', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff', '.tif'].includes(extension)) {
    return { status: 400, body: { error: 'Supported file types are PDF, DOCX, XLSX, CSV, TXT, PPTX, Markdown, and images (PNG, JPG, WEBP, GIF, BMP, TIFF)' } };
  }
  const hash = sourceHash(buffer);
  const id = randomUUID();
  const storageKey = approval?.storage_key || `${id}${extension}`;
  let savedSource = false;
  async function saveSource() {
    if (approval) return;
    await fs.mkdir(UPLOAD_STORAGE_DIR, { recursive: true });
    await fs.writeFile(storedDocumentPath(storageKey), buffer, { flag: 'wx' });
    savedSource = true;
  }

  try {
    const result = await prisma.$transaction(async (db) => {
      async function linkCanvas(result) {
        if (canvasPage) {
          result.page = await db.knowledgePage.update({
            where: { id: canvasPage.id },
            data: { document_id: result.document.id, published_revision: canvasPage.revision },
          });
        }
        return result;
      }
      if (canvasPage) {
        const [page] = await db.$queryRaw `SELECT id, revision, document_id FROM "KnowledgePage"
          WHERE id = ${canvasPage.id} AND user_id = ${user.user_id}
            AND org_id = ${user.org_id} AND workspace_id = ${user.workspace_id} FOR UPDATE`;
        if (!page || page.revision !== canvasPage.revision || page.document_id !== (existingDocumentId || null)) {
          return { error: 'Page changed. Reload before publishing.', status: 409 };
        }
      }
      if (sourceAcl) {
        const stillActive = await db.connectorSource.updateMany({
          where: {
            id: sourceAcl.sourceId, lease_id: sourceAcl.leaseId, enabled: true, lease_until: { gt: new Date() },
            workspace_id: user.workspace_id, org_id: user.org_id, owner_id: user.user_id,
          },
          data: { lease_until: new Date(Date.now() + 120000) },
        });
        if (!stillActive.count) return { status: 409, error: 'Drive sync authorization changed' };
      }
      if (folderPath) await lockDocumentFolders(db, targetDepartmentId);
      const folder = await resolveDocumentFolder(db, {
        workspaceId: user.workspace_id, departmentId: targetDepartmentId,
        folderPath, roleIds: access.roleIds, user,
      });
      if (folder.error) return { error: folder.error, status: folder.status };
      const effectiveRoleIds = [...folder.roleIds].sort();
      const scope = {
        department_id: targetDepartmentId, folder_id: folder.folderId, uploaded_by: user.user_id, filename,
      };
      // Coordinate competing replacement decisions for the same location across backend replicas.
      const lockKey = JSON.stringify(scope);
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text`;
      const accessWhere = {
        ...documentAccessWhere(user, { ignoreSourceAcl: true }),
        source_acl_source_id: sourceAcl?.sourceId || null,
      };
      const replacementTargetId = replaceDocumentId || approval?.base_document_id;
      let reviewedDraft;
      if (approval) {
        const [row] = await db.$queryRaw `SELECT * FROM "DocumentDraft" WHERE id = ${approval.id}
          AND org_id = ${user.org_id} AND workspace_id = ${user.workspace_id} FOR UPDATE`;
        if (!row || row.state !== transitions.approve.from || row.storage_key !== storageKey ||
            row.content_sha256 !== hash || row.uploaded_by !== user.user_id || row.department_id !== targetDepartmentId ||
            JSON.stringify([...row.role_ids].sort()) !== JSON.stringify(effectiveRoleIds)) {
          return { error: 'This draft or its permissions changed during review', status: 409 };
        }
        reviewedDraft = row;
      }
      async function markApproved(result) {
        if (reviewedDraft) {
          await db.documentDraft.update({
            where: { id: reviewedDraft.id },
            data: {
              state: transitions.approve.to, storage_key: null, decided_by: auditRequest.user.user_id,
              approved_document_id: result.document.id,
            },
          });
          if (['unchanged', 'access_updated'].includes(result.disposition)) {
            result.discardedDraftSource = storageKey;
          }
        }
        return result;
      }
      const existing = await db.document.findFirst({
        where: {
          ...accessWhere,
          ...scope,
          ...(replacementTargetId && { id: replacementTargetId }),
          ...(!replacementTargetId && {
            allowed_roles: { every: { role_id: { in: effectiveRoleIds } } },
            AND: effectiveRoleIds.map((role_id) => ({ allowed_roles: { some: { role_id } } })),
          }),
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        include: { ingestion_job: true, allowed_roles: { select: { role_id: true } } },
      });
      if (createOnly && existing) return { error: 'A document with this page identifier already exists', status: 409 };
      if (replacementTargetId && !existing) {
        return { error: 'The selected replacement document is unavailable in this location', status: 409 };
      }
      if (existingDocumentId && !existing) return { error: 'Page access changed. Refresh before publishing.', status: 409 };
      if (!replacementTargetId && !existingDocumentId && !createOnly) {
        const candidates = await db.document.findMany({
          where: { ...accessWhere, ...scope },
          select: { id: true },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          take: 2,
        });
        if (candidates.length > 1) {
          return {
            error: 'Multiple matching documents exist. Resolve the duplicate documents before replacing one.',
            status: 409,
            code: 'DOCUMENT_REPLACEMENT_AMBIGUOUS',
          };
        }
        if (!existing && candidates.length === 1) {
          return {
            error: 'A matching document already exists with different role grants. Confirm replacement to update its permissions.',
            status: 409,
            code: 'DOCUMENT_REPLACEMENT_CONFIRMATION_REQUIRED',
            document_id: candidates[0].id,
          };
        }
      }
      const existingRoleIds = (existing?.allowed_roles || []).map(({ role_id }) => role_id).sort();
      const rolesChanged = Boolean(replacementTargetId) &&
        JSON.stringify(existingRoleIds) !== JSON.stringify(effectiveRoleIds);
      if (requireReview) {
        await saveSource();
        const draft = await db.documentDraft.create({
          data: {
            id, org_id: user.org_id, workspace_id: user.workspace_id,
            department_id: targetDepartmentId, uploaded_by: user.user_id,
            filename, folder_path: folderPath || null, role_ids: effectiveRoleIds,
            storage_key: storageKey, content_sha256: hash,
            base_document_id: existing?.id, base_index_version: existing?.index_version,
            base_access_version: existing?.access_version,
          },
        });
        return { draft };
      }
      if (reviewedDraft && !matchesDraftBase(reviewedDraft, existing)) {
        return { error: 'The published document or its grants changed. Upload the revision again for review.', status: 409 };
      }
      if (existing) {
        const job = existing.ingestion_job;
        const published = existing.status === 'Indexed' || job?.previous_status === 'Indexed';
        const activeHash = await activeSourceHash(existing);
        if (published && activeHash === hash) {
          if (rolesChanged) {
            const changed = await db.document.updateMany({
              where: {
                id: existing.id, ...accessWhere, access_version: existing.access_version,
                status: { not: 'Processing' },
              },
              data: {
                access_version: { increment: 1 },
                inherits_folder_permissions: false,
              },
            });
            if (!changed.count) return { conflict: true };
            await replaceDocumentRoles(db, existing.id, effectiveRoleIds);
            await queueDocumentIndexOperation(db, documentIndexScopeKey(user, existing.id), 'Access');
            return markApproved(await linkCanvas({
              document: {
                ...existing,
                access_version: existing.access_version + 1,
                inherits_folder_permissions: false,
              },
              disposition: 'access_updated',
              permissionsChanged: true,
              updatedRoleIds: effectiveRoleIds,
            }));
          }
          return markApproved(await linkCanvas({ document: existing, disposition: 'unchanged' }));
        }
        if (existing.status === 'Processing') {
          if (rolesChanged) return { conflict: true };
          if (job && hash === (job.replacement_sha256 || activeHash)) {
            return linkCanvas({ document: existing, disposition: 'already_queued' });
          }
          return { conflict: true };
        }
        const stage = published ? 'Queued for replacement' : 'Queued for indexing';
        const queued = await enqueueReindex(db, existing, accessWhere, stage, {
          replacement_storage_key: storageKey,
          replacement_sha256: hash,
        }, rolesChanged ? effectiveRoleIds : undefined);
        if (!queued) return { conflict: true };
        await saveSource();
        return markApproved(await linkCanvas({
          document: {
            ...existing, status: 'Processing', stage, progress: 5,
            ...(rolesChanged && { access_version: existing.access_version + 1 }),
          },
          disposition: published ? 'replacement_queued' : 'queued',
          ...(rolesChanged && { permissionsChanged: true, updatedRoleIds: effectiveRoleIds }),
          discardedSource: job?.replacement_storage_key,
        }));
      }

      await saveSource();
      const document = await db.document.create({
        data: {
          ...scope,
          id,
          inherits_folder_permissions: Boolean(folder.folderId),
          file_type: fileType,
          status: 'Processing',
          stage: 'Queued for indexing',
          progress: 5,
          storage_key: storageKey,
          content_sha256: hash,
          ...(sourceKind && { source_kind: sourceKind }),
          ...(sourceConnectorId && { source_connector_id: sourceConnectorId }),
          ...(sourceName && { source_name: sourceName }),
          ...(sourceAcl && {
            source_acl_source_id: sourceAcl.sourceId,
            source_acl_identities: sourceAcl.identities,
            source_acl_expires_at: sourceAcl.expiresAt,
          }),
          allowed_roles: { create: effectiveRoleIds.map((role_id) => ({ role_id })) },
          ingestion_job: { create: {} },
        },
      });
      return markApproved(await linkCanvas({ document, disposition: 'queued' }));
    });

    if (result.draft) {
      await audit.log(auditRequest, 'document.draft', { type: 'document_draft', id: result.draft.id });
      return { status: 201, body: { draft_id: result.draft.id, filename, disposition: 'draft_saved', status: 'Draft' } };
    }
    if (result.error) {
      return {
        status: result.status,
        body: {
          error: result.error,
          ...(result.code && { code: result.code }),
          ...(result.document_id && { document_id: result.document_id }),
        },
      };
    }
    if (result.conflict) {
      return { status: 409, body: { error: 'A version is already queued for this document. Retry after indexing finishes.' } };
    }
    for (const key of [result.discardedSource, result.discardedDraftSource].filter(Boolean)) {
      await removeDocumentSource(key).catch((error) => {
        logInternalError('[ai] could not remove superseded upload', error);
      });
    }
    const { document, disposition } = result;
    let accessSyncPending = false;
    if (result.permissionsChanged) {
      await audit.log(auditRequest, 'document.access.update', { type: 'document', id: document.id }, {
        allowed_role_ids: result.updatedRoleIds,
      });
    }
    if (disposition === 'access_updated') {
      accessSyncPending = !await syncDocumentIndex(documentIndexScopeKey(user, document.id));
    }
    if (disposition === 'queued' || disposition === 'replacement_queued') {
      await audit.log(auditRequest, 'document.upload', { type: 'document', id: document.id });
    }
    return {
      status: disposition === 'unchanged' || (disposition === 'access_updated' && !accessSyncPending) ? 200 : 202,
      body: {
        document_id: document.id,
        filename,
        disposition,
        status: document.status,
        stage: document.stage,
        progress: document.progress,
        preview_available: Boolean(DOCUMENT_MIME_TYPES[fileType]),
        ...(result.permissionsChanged && { permissions_changed: true }),
        ...(accessSyncPending && { index_sync_pending: true }),
        ...(result.page && { page: result.page }),
      },
    };
  } catch (err) {
    if (savedSource) {
      try {
        const referenced = await prisma.document.findFirst({
          where: { OR: [
            { storage_key: storageKey },
            { ingestion_job: { is: { replacement_storage_key: storageKey } } },
            { index_cleanups: { some: { storage_key: storageKey } } },
          ] },
          select: { id: true },
        });
        const draft = requireReview && await prisma.documentDraft.findUnique({ where: { id }, select: { id: true } });
        const deleting = !referenced && !draft && await prisma.documentIndexOperation.findFirst({
          where: { kind: 'Delete', storage_keys: { has: storageKey } },
          select: { document_id: true },
        });
        if (!referenced && !draft && !deleting) await removeDocumentSource(storageKey);
      } catch (cleanupError) {
        logInternalError('[ai] could not verify saved source after upload error', cleanupError);
      }
    }
    logInternalError('[ai] /ingest failed', err);
    return { status: 500, body: { error: 'Could not save the document for indexing' } };
  }
}

// POST /ai/ingest: a normal upload. Visible only to the uploader's own role, as before.
async function ingest(req, res) {
  if (!req.file) {
    return res.status(400).json({ error: 'A document file is required' });
  }
  let allowedRoleIds = [req.user.role_id];
  if (req.body.allowed_role_ids !== undefined) {
    try {
      allowedRoleIds = typeof req.body.allowed_role_ids === 'string'
        ? JSON.parse(req.body.allowed_role_ids)
        : req.body.allowed_role_ids;
    } catch {
      return res.status(400).json({ error: 'allowed_role_ids must be valid JSON' });
    }
  }
  const departmentId = typeof req.body.department_id === 'string' && req.body.department_id.trim()
    ? req.body.department_id.trim()
    : undefined;
  const replaceDocumentId = req.body.replace_document_id;

  const { status, body } = await ingestDocument({
    user: req.user,
    auditRequest: req,
    buffer: req.file.buffer,
    filename: req.file.originalname,
    allowedRoleIds,
    departmentId,
    folderPath: req.body.folder_path, sourceKind: 'upload',
    ...(replaceDocumentId !== undefined && { replaceDocumentId }),
    ...(req.body.require_review === 'true' && { requireReview: true }),
  });
  res.status(status).json(body);
}

function draftTenant(user) {
  return { org_id: user.org_id, workspace_id: user.workspace_id };
}

function reviewerDraftScope(user) {
  if (!user.is_owner && !user.permissions.includes('documents:manage_access')) return null;
  const { department_id } = documentAccessWhere(user, { manageAccess: true });
  return { ...draftTenant(user), ...(department_id && { department_id }) };
}

function readableDraftScope(user) {
  const reviewScope = reviewerDraftScope(user);
  return {
    ...draftTenant(user),
    OR: [
      { uploaded_by: user.user_id },
      ...(reviewScope ? [{ ...reviewScope, state: { in: ['Review', 'Approved'] } }] : []),
    ],
  };
}

async function listDrafts(req, res) {
  const after = typeof req.query.after === 'string' ? req.query.after : undefined;
  try {
    const reviewScope = reviewerDraftScope(req.user);
    const drafts = await prisma.documentDraft.findMany({
      where: { ...readableDraftScope(req.user), ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' }, take: 51,
      select: {
        id: true, filename: true, state: true, uploaded_by: true, department_id: true,
        base_document_id: true, approved_document_id: true, updated_at: true,
      },
    });
    return res.set('Cache-Control', 'no-store').json({
      next_cursor: drafts.length > 50 ? drafts[49].id : null,
      drafts: drafts.slice(0, 50).map(({ uploaded_by, department_id, ...draft }) => {
        const owned = uploaded_by === req.user.user_id;
        const canDecide = draft.state === 'Review' && !!reviewScope &&
          (!reviewScope.department_id || reviewScope.department_id.in.includes(department_id));
        return { ...draft, owned, can_decide: canDecide, can_approve: canDecide && !owned };
      }),
    });
  } catch (error) {
    logInternalError('[document-review] list failed', error);
    return res.status(500).json({ error: 'Could not load document drafts' });
  }
}

async function downloadDraft(req, res) {
  try {
    const draft = await prisma.documentDraft.findFirst({
      where: { ...readableDraftScope(req.user), id: req.params.id, storage_key: { not: null } },
      select: { filename: true, storage_key: true },
    });
    if (!draft) return res.status(404).json({ error: 'Review copy unavailable' });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.download(storedDocumentPath(draft.storage_key), draft.filename, (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: 'Review copy unavailable' });
    });
  } catch (error) {
    logInternalError('[document-review] download failed', error);
    return res.status(500).json({ error: 'Could not download review copy' });
  }
}

async function transitionDraft(req, res) {
  const action = req.params.action;
  if (!Object.hasOwn(transitions, action)) return res.status(404).json({ error: 'Unknown review action' });
  const scope = action === 'submit'
    ? { ...draftTenant(req.user), uploaded_by: req.user.user_id } : reviewerDraftScope(req.user);
  if (!scope) return res.status(403).json({ error: 'Document review permission required' });
  const transition = transitions[action];
  const where = { ...scope, id: req.params.id, state: transition.from };
  try {
    if (action === 'approve') {
      const draft = await prisma.documentDraft.findFirst({ where });
      if (!draft?.storage_key) return res.status(404).json({ error: 'Review copy unavailable' });
      if (draft.uploaded_by === req.user.user_id) {
        await audit.log(req, 'document.approve', { type: 'document_draft', id: draft.id }, {
          status: 'failed', reason: 'self_approval',
        });
        return res.status(403).json({ error: 'Another reviewer must approve this draft' });
      }
      const author = await prisma.user.findUnique({ where: { id: draft.uploaded_by }, select: principalSelect });
      if (!author?.active) return res.status(409).json({ error: 'The draft author can no longer publish this document' });
      const user = principalFromUser(author);
      if (user.org_id !== draft.org_id || user.workspace_id !== draft.workspace_id ||
          (!user.is_owner && (user.role_scope_review_required || !user.permissions.includes('documents:upload')))) {
        return res.status(409).json({ error: 'The draft author can no longer publish this document' });
      }
      const queued = await ingestDocument({
        user, auditRequest: req, buffer: await fs.readFile(storedDocumentPath(draft.storage_key)),
        filename: draft.filename, departmentId: draft.department_id, folderPath: draft.folder_path,
        allowedRoleIds: draft.role_ids, approval: draft,
      });
      if (queued.status >= 400) return res.status(queued.status).json(queued.body);
      await audit.log(req, 'document.approve', { type: 'document_draft', id: draft.id }, {
        document_id: queued.body.document_id,
      });
      return res.json({ state: transition.to, document_id: queued.body.document_id });
    }

    const changed = await prisma.documentDraft.updateMany({
      where, data: { state: transition.to, decided_by: action === 'return' ? req.user.user_id : null },
    });
    if (!changed.count) return res.status(404).json({ error: 'Draft is unavailable for this transition' });
    await audit.log(req, 'document.' + action, { type: 'document_draft', id: req.params.id });
    return res.json({ state: transition.to });
  } catch (error) {
    logInternalError('[document-review] transition failed', error);
    return res.status(500).json({ error: 'Could not change review status' });
  }
}

async function deleteDraft(req, res) {
  const where = { ...draftTenant(req.user), uploaded_by: req.user.user_id, id: req.params.id, state: 'Draft' };
  try {
    const draft = await prisma.documentDraft.findFirst({ where, select: { storage_key: true } });
    if (!draft) return res.status(404).json({ error: 'Draft unavailable' });
    const removed = await prisma.documentDraft.deleteMany({ where });
    if (!removed.count) return res.status(409).json({ error: 'Draft state changed. Reload before deleting.' });
    await removeDocumentSource(draft.storage_key).catch((error) => logInternalError('[document-review] cleanup failed', error));
    return res.status(204).end();
  } catch (error) {
    logInternalError('[document-review] delete failed', error);
    return res.status(500).json({ error: 'Could not delete draft' });
  }
}

const VISUAL_VECTOR_COLLECTIONS = [
  'ekip_visual_documents',
  'ekip_visual_documents_maxsim',
];
const DOCUMENT_VECTOR_COLLECTIONS = ['ekip_documents_hybrid', 'ekip_documents', ...VISUAL_VECTOR_COLLECTIONS];

async function deleteDocumentVectors(collection, documentId, orgId, versionFilter = {}) {
  const options = { timeout: 5000 };
  try {
    await axios.get(`${QDRANT_URL}/collections/${collection}`, options);
  } catch (err) {
    if (err.response?.status === 404) return;
    throw err;
  }

  const deletion = await axios.post(
    `${QDRANT_URL}/collections/${collection}/points/delete?wait=true`,
    {
      filter: {
        ...versionFilter,
        must: [
          { key: 'document_id', match: { value: documentId } },
          { key: 'org_id', match: { value: orgId } },
          ...(versionFilter.must || []),
        ],
      },
    },
    options,
  );
  if (deletion.data?.status !== 'ok' || deletion.data.result?.status !== 'completed') {
    throw new Error(`Qdrant did not confirm deletion from ${collection}`);
  }
}

async function cleanReindexVectors(documentId, orgId, version) {
  const versionFilter = version == null
    ? { should: [
      { is_empty: { key: 'index_version' } },
      { key: 'index_version', match: { value: documentId } },
    ] }
    : { must: [{ key: 'index_version', match: { value: version } }] };
  for (const collection of DOCUMENT_VECTOR_COLLECTIONS) {
    await deleteDocumentVectors(collection, documentId, orgId, versionFilter);
  }
}

async function cleanReindexPageImages(documentId, version) {
  await deleteDocumentPageImages(
    documentId,
    (imageVersion) => (imageVersion ?? null) === (version ?? null)
  );
}

async function writeDocumentVectorPayload(collection, documentId, orgId, payload, version, workspaceId) {
  const options = { timeout: QDRANT_PUBLISH_TIMEOUT_MS };
  try {
    await axios.get(`${QDRANT_URL}/collections/${collection}`, options);
  } catch (err) {
    if (err.response?.status === 404) return;
    throw err;
  }
  const response = await axios.post(
    `${QDRANT_URL}/collections/${collection}/points/payload?wait=true`,
    {
      payload,
      filter: {
        must: [
          { key: 'document_id', match: { value: documentId } },
          { key: 'org_id', match: { value: orgId } },
          ...(workspaceId ? [{ key: 'workspace_id', match: { value: workspaceId } }] : []),
          ...(version ? [{ key: 'index_version', match: { value: version } }] : []),
        ],
        // An older write can still reach Qdrant after its HTTP request times out.
        ...(!version && { should: aclRevisionConditions(payload.acl_revision) }),
      },
    },
    options
  );
  if (response.data.status !== 'ok') {
    throw new Error(`Qdrant did not confirm payload update in ${collection}`);
  }
}

async function replaceDocumentRoles(db, id, roleIds) {
  await db.documentRoleAccess.deleteMany({ where: { document_id: id } });
  if (roleIds.length) {
    await db.documentRoleAccess.createMany({
      data: roleIds.map((role_id) => ({ document_id: id, role_id })),
    });
  }
}

async function applyDocumentIndexOperation(db, job) {
  const { document_id: id, org_id: orgId, workspace_id: workspaceId } = job;
  let operations;
  if (job.kind === 'Delete') {
    const scope = { must: [{ key: 'workspace_id', match: { value: workspaceId } }] };
    operations = [
      ...DOCUMENT_VECTOR_COLLECTIONS.map((collection) => deleteDocumentVectors(collection, id, orgId, scope)),
      deleteDocumentPageImages(id),
      ...job.storage_keys.map(removeDocumentSource),
    ];
  } else {
    const document = await db.document.findFirst({
      where: { id, department: { workspace: { id: workspaceId, org_id: orgId } } },
      select: {
        department_id: true, inherits_folder_permissions: true, access_version: true,
        source_acl_source_id: true,
        allowed_roles: { select: { role_id: true } },
        folder: { select: { allowed_roles: { select: { role_id: true } } } },
      },
    });
    if (!document) return;
    const payload = {
      department_id: document.department_id,
      allowed_role_ids: effectiveDocumentRoles(document),
      acl_revision: document.access_version,
      ...(document.source_acl_source_id && { source_acl_managed: true }),
    };
    operations = DOCUMENT_VECTOR_COLLECTIONS.map((collection) =>
      writeDocumentVectorPayload(collection, id, orgId, payload, null, workspaceId));
  }
  const results = await Promise.allSettled(operations);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

async function nextDocumentIndexOperation(scope) {
  return runDocumentIndexOperation(prisma, applyDocumentIndexOperation, scope);
}

async function syncDocumentIndex(scope) {
  try {
    return await nextDocumentIndexOperation(scope);
  } catch (error) {
    logInternalError('[document-index] deferred propagation', error);
    return false;
  }
}

function managedFolderDepartments(user) {
  if (user.is_owner || user.role_scope !== 'department') return null;
  return [...new Set([
    user.role_department_id,
    ...(user.authorized_department_ids || []),
  ].filter(Boolean))];
}

function deletableFolderWhere(user) {
  return {
    workspace_id: user.workspace_id,
    workspace: { org_id: user.org_id },
    ...(!user.is_owner && {
      department_id: documentAccessWhere(user).department_id,
      allowed_roles: { some: { role_id: user.role_id } },
    }),
  };
}

async function listDocumentFolders(req, res) {
  try {
    const user = req.user;
    const canManage = user.is_owner || user.permissions.includes('documents:manage_access');
    const canDelete = user.is_owner || user.permissions.includes('documents:delete');
    const departmentIds = managedFolderDepartments(user);
    const deleteWhere = deletableFolderWhere(user);
    const folders = await prisma.documentFolder.findMany({
      where: canManage ? {
        workspace_id: user.workspace_id,
        workspace: { org_id: user.org_id },
        ...(departmentIds && { department_id: { in: departmentIds } }),
      } : deleteWhere,
      select: {
        id: true,
        department_id: true,
        department: { select: { name: true } },
        parent_folder_id: true,
        name: true,
        relative_path: true,
        permissions_inherited: true,
        allowed_roles: { select: { role_id: true } },
        _count: { select: {
          documents: { where: documentAccessWhere(user, { manageAccess: true }) },
          children: canManage ? true : { where: deleteWhere },
        } },
      },
      orderBy: [{ department_id: 'asc' }, { relative_path: 'asc' }],
    });
    return res.json({
      folders: folders.map(({ allowed_roles: allowedRoles, department, ...folder }) => ({
        ...folder,
        department_name: department?.name || '',
        ...(canManage && { allowed_role_ids: allowedRoles.map(({ role_id }) => role_id) }),
        can_delete: canDelete && (user.is_owner || (
          deleteWhere.department_id.in.includes(folder.department_id) &&
          allowedRoles.some(({ role_id }) => role_id === user.role_id)
        )),
      })),
    });
  } catch (err) {
    logInternalError('[ai] document folder lookup failed', err);
    return res.status(500).json({ error: 'Failed to load document folders' });
  }
}

const documentStorageRelations = {
  ingestion_job: { select: { replacement_storage_key: true } },
  index_cleanups: { select: { storage_key: true } },
};

function documentStorageKeys(document) {
  return [...new Set([
    document.storage_key,
    document.ingestion_job?.replacement_storage_key,
    ...document.index_cleanups.map(({ storage_key }) => storage_key),
  ].filter(Boolean))];
}

async function deleteDocumentFolder(req, res) {
  const { id } = req.params;
  const user = req.user;
  const folderAccess = deletableFolderWhere(user);
  try {
    const result = await prisma.$transaction(async (db) => {
      const folder = await db.documentFolder.findFirst({
        where: { id, ...folderAccess },
        select: { department_id: true, relative_path: true },
      });
      if (!folder) return { status: 404, error: 'Folder not found' };
      await lockDocumentFolders(db, folder.department_id);

      const descendants = await db.$queryRaw`
        WITH RECURSIVE tree AS (
          SELECT "id" FROM "DocumentFolder" WHERE "id" = ${id}
          UNION
          SELECT child."id" FROM "DocumentFolder" AS child
          JOIN tree ON child."parent_folder_id" = tree."id"
        )
        SELECT "id" FROM tree
      `;
      const folderIds = descendants.map((entry) => entry.id);
      if (!folderIds.length) return { status: 404, error: 'Folder not found' };
      const folderCount = await db.documentFolder.count({
        where: { id: { in: folderIds }, AND: [folderAccess, { department_id: folder.department_id }] },
      });
      if (folderCount !== folderIds.length) {
        return { status: 403, error: 'You need access to every subfolder before deleting this folder' };
      }

      const folderDocuments = { folder_id: { in: folderIds } };
      const documentAccess = documentAccessWhere(user, { includeApprovedRequests: false, ignoreSourceAcl: true });
      const documents = await db.document.findMany({
        where: { ...folderDocuments, ...documentAccess },
        select: { id: true, status: true, access_version: true, storage_key: true, ...documentStorageRelations },
        orderBy: { id: 'asc' },
      });
      if (documents.length !== await db.document.count({ where: folderDocuments })) {
        return { status: 403, error: 'You need access to every document before deleting this folder' };
      }
      if (documents.some(({ status }) => status === 'Processing')) {
        return { status: 409, error: 'Wait for files in this folder to finish processing before deleting it' };
      }
      if (documents.length) {
        const removed = await db.document.deleteMany({
          where: {
            ...folderDocuments,
            ...documentAccess,
            status: { not: 'Processing' },
            AND: [{ OR: documents.map(({ id, access_version }) => ({ id, access_version })) }],
          },
        });
        if (removed.count !== documents.length) {
          throw Object.assign(new Error('Folder contents changed. Refresh and try again.'), { status: 409 });
        }
        await db.connectorFile.updateMany({
          where: { document_id: { in: documents.map(({ id }) => id) } },
          data: { suppressed: true },
        });
        for (const document of documents) {
          await queueDocumentIndexOperation(db, documentIndexScopeKey(user, document.id), 'Delete',
            documentStorageKeys(document));
        }
      }
      await db.documentFolder.delete({ where: { id } });
      return { label: folder.relative_path, folderCount, documentCount: documents.length };
    }, { timeout: 20000 });
    if (result.error) return res.status(result.status).json({ error: result.error });

    const counts = { folder_count: result.folderCount, document_count: result.documentCount };
    await audit.log(req, 'document.folder.delete', { type: 'document_folder', id, label: result.label }, counts);
    return res.status(result.documentCount ? 202 : 200).json({
      deleted: true, ...counts, index_sync_pending: result.documentCount > 0,
    });
  } catch (err) {
    if (err.status === 409 || err.code === 'P2034') {
      return res.status(409).json({ error: 'Folder contents changed. Refresh and try again.' });
    }
    logInternalError('[ai] folder deletion failed', err);
    return res.status(500).json({ error: 'Failed to delete folder' });
  }
}

async function updateDocumentFolderAccess(req, res) {
  const { id } = req.params;
  const { allowed_role_ids: allowedRoleIds } = req.body || {};
  try {
    const result = await prisma.$transaction(async (db) => {
      const departmentIds = managedFolderDepartments(req.user);
      const folder = await db.documentFolder.findFirst({
        where: {
          id,
          workspace_id: req.user.workspace_id,
          workspace: { org_id: req.user.org_id },
          ...(departmentIds && { department_id: { in: departmentIds } }),
        },
        select: { id: true, workspace_id: true, department_id: true },
      });
      if (!folder) return { status: 404, error: 'Folder not found' };
      await lockDocumentFolders(db, folder.department_id);

      const access = await validateAllowedRoleIds(db, allowedRoleIds, req.user, folder.department_id);
      if (access.error) return { status: 400, error: access.error };

      const inherited = await db.documentFolder.findMany({
        where: {
          workspace_id: folder.workspace_id, department_id: folder.department_id, permissions_inherited: true,
        },
        select: { id: true, parent_folder_id: true },
      });
      const folderIds = new Set([id]);
      for (const parentId of folderIds) {
        for (const child of inherited) {
          if (child.parent_folder_id === parentId) folderIds.add(child.id);
        }
      }

      const docScope = { folder_id: { in: [...folderIds] }, inherits_folder_permissions: true };
      const documents = await db.document.findMany({
        where: docScope,
        select: { id: true, status: true, access_version: true },
        orderBy: { id: 'asc' },
      });
      if (documents.some(({ status }) => status === 'Processing')) {
        return { status: 409, error: 'Wait for documents in this folder tree to finish processing before changing folder access' };
      }

      await db.documentFolderRoleAccess.deleteMany({ where: { folder_id: { in: [...folderIds] } } });
      await db.documentFolderRoleAccess.createMany({
        data: [...folderIds].flatMap((folder_id) => access.roleIds.map((role_id) => ({ folder_id, role_id }))),
      });
      await db.documentFolder.update({ where: { id }, data: { permissions_inherited: false } });

      for (const document of documents) {
        const updated = await db.document.updateMany({
          where: { ...docScope, id: document.id, access_version: document.access_version, status: { not: 'Processing' } },
          data: { access_version: { increment: 1 } },
        });
        if (!updated.count) throw Object.assign(new Error('Document access changed'), { status: 409 });
        await replaceDocumentRoles(db, document.id, access.roleIds);
        await queueDocumentIndexOperation(db, documentIndexScopeKey(req.user, document.id), 'Access');
      }
      return { roles: access.roleIds, pending: documents.length > 0 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    await audit.log(req, 'document.folder_access.update', { type: 'document_folder', id });
    if (result.pending) res.status(202);
    return res.json({
      updated: true, allowed_role_ids: result.roles,
      ...(result.pending && { index_sync_pending: true }),
    });
  } catch (err) {
    if (err.status === 409 || err.code === 'P2034') {
      return res.status(409).json({ error: 'Folder access changed. Reload the folder and try again.' });
    }
    logInternalError('[ai] document folder access update failed', err);
    return res.status(500).json({ error: 'Could not save folder access.' });
  }
}

async function updateDocumentAccess(req, res) {
  const { id } = req.params;
  const { allowed_role_ids: allowedRoleIds } = req.body || {};
  const accessWhere = documentAccessWhere(req.user, { manageAccess: true });
  try {
    const document = await prisma.document.findFirst({
      where: { id, ...accessWhere },
      select: { id: true, department_id: true, status: true, access_version: true },
    });
    if (!document) return res.status(404).json({ error: 'Document not found' });
    if (document.status === 'Processing') {
      return res.status(409).json({ error: 'Wait for processing to finish before changing access' });
    }
    let targetDepartmentId = document.department_id;
    if (req.body?.department_id !== undefined) {
      const department = await validateDocumentDepartment(prisma, req.user, req.body.department_id);
      if (department.error) return res.status(department.status).json({ error: department.error });
      targetDepartmentId = department.departmentId;
    }
    const access = await validateAllowedRoleIds(prisma, allowedRoleIds, req.user, targetDepartmentId);
    if (access.error) return res.status(400).json({ error: access.error });

    const scope = documentIndexScopeKey(req.user, id);
    const saved = await prisma.$transaction(async (db) => {
      const updated = await db.document.updateMany({
        where: { id, ...accessWhere, access_version: document.access_version, status: { not: 'Processing' } },
        data: {
          access_version: { increment: 1 },
          inherits_folder_permissions: false,
          department_id: targetDepartmentId,
          ...(targetDepartmentId !== document.department_id && { folder_id: null }),
        },
      });
      if (!updated.count) return false;
      await replaceDocumentRoles(db, id, access.roleIds);
      await queueDocumentIndexOperation(db, scope, 'Access');
      return true;
    });
    if (!saved) return res.status(409).json({ error: 'Document changed. Reload the document and try again.' });

    await audit.log(req, 'document.access.update', { type: 'document', id });
    const synced = await syncDocumentIndex(scope);
    if (!synced) res.status(202);
    return res.json({
      updated: true, allowed_role_ids: access.roleIds, department_id: targetDepartmentId,
      ...(!synced && { index_sync_pending: true }),
    });
  } catch (err) {
    logInternalError('[ai] document access update failed', err);
    return res.status(500).json({ error: 'Could not save document access.' });
  }
}

async function reindexDocument(req, res) {
  const { id } = req.params;
  const documentAccess = documentAccessWhere(req.user, { includeApprovedRequests: false });

  try {
    const document = await prisma.document.findFirst({
      where: { id, ...documentAccess },
      include: {
        allowed_roles: { select: { role_id: true } },
        ingestion_job: { select: { replacement_storage_key: true } },
      },
    });
    if (!document) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    if (document.status === 'Processing') {
      return res.status(409).json({ error: 'Document is already being processed.' });
    }
    const source = document.ingestion_job?.replacement_storage_key || document.storage_key;
    if (!source) {
      return res.status(409).json({
        error: 'The original file is unavailable. Re-upload this document to re-index it.',
      });
    }

    if (!DOCUMENT_MIME_TYPES[document.file_type]) {
      return res.status(415).json({ error: 'This document type cannot be re-indexed.' });
    }
    if (!document.allowed_roles.length) {
      return res.status(409).json({
        error: 'The document has no valid access roles and cannot be re-indexed.',
      });
    }

    try {
      await fs.access(storedDocumentPath(source));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      return res.status(409).json({
        error: 'The original file is unavailable. Re-upload this document to re-index it.',
      });
    }

    const queued = await prisma.$transaction((db) => enqueueReindex(
      db, document, documentAccess, 'Queued for re-indexing'
    ));
    if (!queued) {
      return res.status(409).json({ error: 'Document changed while preparing to re-index. Retry the request.' });
    }
    await audit.log(req, 'document.reindex', { type: 'document', id });
    return res.status(202).json({ message: 'Re-index queued.', id });
  } catch (err) {
    logInternalError('[ai] /documents/:id/reindex failed', err);
    return res.status(500).json({ error: 'Failed to re-index document' });
  }
}

async function discardIngestAttempt(id, orgId, version) {
  const results = await Promise.allSettled([
    cleanReindexVectors(id, orgId, version),
    cleanReindexPageImages(id, version),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') logInternalError('[ai] could not remove failed index', result.reason);
  }
}

async function nextDocumentCleanup() {
  const cleanup = await prisma.documentIndexCleanup.findFirst({
    where: { available_at: { lte: new Date() } },
    orderBy: { available_at: 'asc' },
  });
  if (!cleanup) return;
  const where = { id: cleanup.id };
  try {
    await cleanReindexVectors(cleanup.document_id, cleanup.org_id, cleanup.index_version);
    await cleanReindexPageImages(cleanup.document_id, cleanup.index_version);
    await removeDocumentSource(cleanup.storage_key);
    await prisma.documentIndexCleanup.deleteMany({ where });
  } catch (error) {
    logInternalError('[ai] retired index cleanup will retry', error);
    await prisma.documentIndexCleanup.updateMany({
      where, data: { available_at: new Date(Date.now() + 30_000) },
    });
  }
}

async function processIngestAttempt(job, { renew, complete }) {
  const id = job.document_id;
  const version = job.lease_id;
  const document = await prisma.document.findUnique({
    where: { id },
    include: {
      allowed_roles: true, department: { include: { workspace: true } },
      folder: { select: { allowed_roles: { select: { role_id: true } } } },
      versions: { orderBy: { number: 'desc' }, take: 1 },
    },
  });
  const orgId = document.department.workspace.org_id;
  if (job.abandoned_version && job.abandoned_version !== document.index_version) {
    await discardIngestAttempt(id, orgId, job.abandoned_version);
  }
  if (job.exhausted) {
    throw Object.assign(new Error('Indexing interrupted too many times'), { retryable: false });
  }

  const newSource = job.replacement_storage_key;
  const replacesIndex = job.previous_status === 'Indexed';
  const retired = replacesIndex || (newSource && document.storage_key) ? {
    document_id: id,
    org_id: orgId,
    index_version: document.index_version,
    storage_key: newSource ? document.storage_key : null,
  } : null;
  try {
    const roleIds = effectiveDocumentRoles(document);
    const buffer = await fs.readFile(storedDocumentPath(newSource || document.storage_key));
    const hash = sourceHash(buffer);
    const expectedHash = newSource ? job.replacement_sha256 : document.content_sha256;
    if (expectedHash && expectedHash !== hash) {
      throw Object.assign(new Error('Stored file hash changed'), { retryable: false });
    }
    const currentEdition = document.versions?.[0];
    const nextNumber = currentEdition ? currentEdition.number + 1 : 1;
    const edition = !currentEdition || (newSource && document.content_sha256 !== hash) ? {
      document_id: id,
      number: nextNumber,
      content_sha256: hash,
      supersedes_id: currentEdition?.supersedes_id ?? null,
    } : null;
    const form = new FORM_DATA();
    form.append('rbac', JSON.stringify({
      org_id: orgId,
      workspace_id: document.department.workspace_id,
      department_id: document.department_id,
      role_id: roleIds[0],
      is_owner: false,
      user_id: document.uploaded_by,
      allowed_role_ids: roleIds,
    }));
    form.append('document_id', id);
    form.append('index_version', version);
    form.append('staged', 'true');
    if (document.created_at) form.append('created_at', document.created_at.toISOString());
    if (!job.previous_status || job.previous_status === 'Failed') form.append('allow_visual_fallback', 'true');
    form.append('file', buffer, {
      filename: document.filename,
      contentType: DOCUMENT_MIME_TYPES[document.file_type],
    });
    const { data } = await axios.post(`${AI_SERVICE_URL}/ingest`, form, {
      headers: { ...form.getHeaders(), ...AI_SERVICE_HEADERS },
      timeout: AI_INGEST_TIMEOUT_MS,
    });

    await renew();
    await complete(document, {
      status: data.status || 'Indexed',
      stage: data.warning || 'Complete',
      progress: 100,
      chunk_count: data.chunk_count || 0,
      index_version: version,
      ...(newSource && { storage_key: newSource }),
      content_sha256: hash,
      ...(edition && { version_number: edition.number }),
      ...(replacesIndex && { access_version: { increment: 1 } }),
    }, async () => {
      for (const collection of DOCUMENT_VECTOR_COLLECTIONS) {
        await writeDocumentVectorPayload(collection, id, orgId, {
          index_pending: false,
          department_id: document.department_id,
          allowed_role_ids: roleIds,
          acl_revision: (document.access_version ?? 1) + Number(replacesIndex),
          ...(document.source_acl_source_id && { source_acl_managed: true }),
        }, version);
      }
    }, retired, edition);
    // Only committed editions can supersede a previously searchable upload.
    try {
      await axios.post(AI_SERVICE_URL + '/index/refresh-latest', {
        org_id: orgId, workspace_id: document.department.workspace_id, filename: document.filename,
      }, { headers: AI_SERVICE_HEADERS, timeout: 15000 });
    } catch (err) {
      logInternalError('[ai] latest flags need reconciliation', err);
    }
  } catch (err) {
    const current = await prisma.document.findUnique({ where: { id }, select: { index_version: true } });
    if (current?.index_version !== version) {
      await discardIngestAttempt(id, orgId, version);
    }
    throw err;
  }
}

async function nextDocumentIngestion() {
  const ran = await runDocumentJob(prisma, processIngestAttempt, (err) => {
    const status = err.response?.status;
    const clientError = status >= 400 && status < 500 && ![408, 429].includes(status);
    return {
      retryable: err.retryable !== false && err.code !== 'ENOENT' && !clientError,
      message: err.code === 'ENOENT' ? 'Original file unavailable' : documentFailureStage(err),
    };
  });
  await nextDocumentCleanup();
  return ran;
}

const MAX_DOCUMENT_PAGE_SIZE = 100;
const DOCUMENT_SORTS = {
  newest: { field: 'created_at', direction: 'desc' },
  oldest: { field: 'created_at', direction: 'asc' },
  name: { field: 'filename', direction: 'asc' },
};
const DOCUMENT_STATUSES = ['Indexed', 'Processing', 'Failed', 'Timed out'];

function decodeDocumentCursor(value, sort) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,4096}$/.test(value)) {
    throw new Error('Invalid document cursor');
  }
  const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  if (!Array.isArray(cursor) || cursor.length !== (sort === 'name' ? 3 : 2)) {
    throw new Error('Invalid document cursor');
  }
  const [id, timestamp, filename] = cursor;
  if (typeof id !== 'string' || !id || id.includes('\0')) throw new Error('Invalid document cursor');
  if (sort === 'name' && (typeof filename !== 'string' || filename.includes('\0'))) {
    throw new Error('Invalid document cursor');
  }
  if (timestamp === null) return { id, created_at: null, filename };
  const date = new Date(timestamp);
  if (typeof timestamp !== 'string' || date.toISOString() !== timestamp) {
    throw new Error('Invalid document cursor');
  }
  return { id, created_at: date, filename };
}

function compareLegacyDocuments(left, right, sort) {
  if (sort === 'name' && left.filename !== right.filename) return left.filename < right.filename ? -1 : 1;
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1;
}

async function listLegacyDocuments(user, cursor, search, sort) {
  const indexedDocuments = new Map();
  let offset;

  do {
    let response;
    try {
      response = await axios.post(
        `${QDRANT_URL}/collections/ekip_documents_hybrid/points/scroll`,
        {
          filter: {
            ...qdrantAccessFilter(user, { manageAccess: true }),
            must_not: [{ key: 'index_pending', match: { value: true } }],
          },
          limit: 5000,
          offset,
          with_payload: ['document_id', 'filename', 'file_type', 'department_id'],
          with_vector: false,
        }
      );
    } catch (err) {
      if (
        err.response?.status === 404 &&
        err.response.data?.status?.error ===
          "Not found: Collection `ekip_documents_hybrid` doesn't exist!"
      ) return [];
      throw err;
    }
    const result = response.data.result;

    for (const point of result.points) {
      const payload = point.payload || {};
      const id = payload.document_id;
      if (typeof id !== 'string' || !id) continue;

      const document = indexedDocuments.get(id) || {
        id,
        filename: typeof payload.filename === 'string' ? payload.filename : '',
        file_type: payload.file_type || '',
        department_id: payload.department_id || null,
        status: 'Indexed',
        chunk_count: 0,
        created_at: null,
      };
      if ((cursor && compareLegacyDocuments(document, cursor, sort) <= 0) ||
          (search && !document.filename.toLowerCase().includes(search))) continue;
      document.chunk_count += 1;
      indexedDocuments.set(id, document);
    }

    offset = result.next_page_offset;
  } while (offset !== null && offset !== undefined);

  // Database rows take precedence even when they are outside the current page.
  const candidateIds = [...indexedDocuments.keys()];
  for (let i = 0; i < candidateIds.length; i += 1000) {
    const ids = candidateIds.slice(i, i + 1000);
    const saved = await prisma.document.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    for (const { id } of saved) indexedDocuments.delete(id);
    if (ids.every((id) => !indexedDocuments.has(id))) continue;
    const pending = await prisma.documentIndexOperation.findMany({
      where: { org_id: user.org_id, workspace_id: user.workspace_id, kind: 'Delete', document_id: { in: ids } },
      select: { document_id: true },
    });
    for (const { document_id } of pending) indexedDocuments.delete(document_id);
  }

  return [...indexedDocuments.values()].sort((left, right) => compareLegacyDocuments(left, right, sort)).map((document) => ({
    ...document,
    preview_available: false,
  }));
}

async function listDocuments(req, res) {
  const { limit: requestedLimit, cursor: requestedCursor, q = '', status = '', sort = 'newest', source = '' } = req.query;
  if (requestedLimit !== undefined && (
    typeof requestedLimit !== 'string' ||
    !/^[1-9]\d*$/.test(requestedLimit) ||
    Number(requestedLimit) > MAX_DOCUMENT_PAGE_SIZE
  )) {
    return res.status(400).json({ error: 'limit must be an integer from 1 to 100' });
  }
  if (typeof q !== 'string' || q.length > 200 || q.includes('\0') ||
      (status !== '' && !DOCUMENT_STATUSES.includes(status)) ||
      typeof sort !== 'string' || !Object.hasOwn(DOCUMENT_SORTS, sort)) {
    return res.status(400).json({ error: 'Choose a valid search, document status, and sort order' });
  }
  const limit = Number(requestedLimit ?? MAX_DOCUMENT_PAGE_SIZE);
  const search = q.trim();
  const { field, direction } = DOCUMENT_SORTS[sort];
  let cursor;
  try {
    if (requestedCursor !== undefined) cursor = decodeDocumentCursor(requestedCursor, sort);
  } catch {
    return res.status(400).json({ error: 'Invalid document cursor' });
  }

  try {
    let documents = [];
    if (cursor?.created_at !== null) {
      const filters = [];
      if (cursor) {
        const boundary = direction === 'asc' ? 'gt' : 'lt';
        filters.push({ OR: [
          { [field]: { [boundary]: cursor[field] } },
          { [field]: cursor[field], id: { [boundary]: cursor.id } },
        ] });
      }
      if (search) {
        const contains = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' };
        filters.push({ OR: [{ filename: contains }, { folder: { relative_path: contains } }] });
      }
      const baseAccess = documentAccessWhere(req.user, { manageAccess: true });
      const sourceFilter = source === 'unknown' ? { source_kind: null } : source ? { source_kind: String(source) } : {};
      const [savedDocuments, groupedSources] = await Promise.all([
        prisma.document.findMany({
          where: {
            ...baseAccess,
            ...(status && { status }),
            ...sourceFilter,
            ...(filters.length && { AND: filters }),
          },
          select: {
            id: true,
            department_id: true,
            department: { select: { id: true, name: true } },
            filename: true,
            file_type: true,
            status: true,
            stage: true,
            progress: true,
            chunk_count: true,
            version_number: true,
            storage_key: true,
            created_at: true,
            source_kind: true,
            source_connector_id: true,
            source_name: true,
            allowed_roles: { select: { role_id: true } },
            inherits_folder_permissions: true,
            folder: {
              select: {
                name: true,
                relative_path: true,
                parent_folder_id: true,
                permissions_inherited: true,
              },
            },
          },
          orderBy: [{ [field]: direction }, { id: direction }],
          take: limit + 1,
        }),
        typeof prisma.document.groupBy === 'function'
          ? prisma.document.groupBy({
            by: ['source_kind'],
            where: baseAccess,
            _count: { _all: true },
          })
          : null,
      ]);
      req._sourceCounts = Array.isArray(groupedSources)
        ? Object.fromEntries(groupedSources.map((g) => [g.source_kind || 'unknown', g._count._all]))
        : undefined;
      documents = savedDocuments.map(({
        storage_key: storageKey,
        allowed_roles: allowedRoles,
        department,
        folder,
        ...document
      }) => ({
        ...document,
        department_name: department?.name || '',
        folder_path: folder?.relative_path || '',
        allowed_role_ids: allowedRoles.map((role) => role.role_id),
        preview_available: Boolean(storageKey && DOCUMENT_MIME_TYPES[document.file_type]),
      }));
    }

    let warning;
    if ((!status || status === 'Indexed') && documents.length <= limit) {
      try {
        const legacyDocuments = await listLegacyDocuments(
          req.user,
          cursor?.created_at === null ? cursor : undefined,
          search.toLowerCase(),
          sort
        );
        documents.push(...legacyDocuments.slice(0, limit + 1 - documents.length));
      } catch (err) {
        logInternalError('[ai] indexed document history unavailable', err);
        warning = 'Previously indexed documents could not be loaded from the AI index';
      }
    }

    const page = documents.slice(0, limit);
    const last = page[page.length - 1];
    return res.json({
      documents: page,
      nextCursor: documents.length > limit
        ? Buffer.from(JSON.stringify([
          last.id, last.created_at, ...(sort === 'name' ? [last.filename] : []),
        ])).toString('base64url')
        : null,
      ...(warning && { warning }),
      ...(req._sourceCounts && { source_counts: req._sourceCounts }),
    });
  } catch (err) {
    logInternalError('[ai] /documents failed', err);
    return res.status(500).json({ error: 'Failed to load documents' });
  }
}

function previewEditionWhere(version) {
  if (version === undefined) return {};
  if (typeof version !== 'string' || !/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2147483647) return null;
  return { version_number: Number(version) };
}

async function previewDocument(req, res) {
  const resource = { type: 'document', id: req.params.id };
  const edition = previewEditionWhere(req.query?.version);
  if (!edition) return res.status(400).json({ error: 'Invalid document version' });
  try {
    const document = await prisma.document.findFirst({
      where: {
        id: req.params.id,
        ...documentAccessWhere(req.user),
        storage_key: { not: null },
        ...edition,
      },
      select: { filename: true, file_type: true, storage_key: true },
    });
    if (!document) {
      return res.status(404).json({
        error: edition.version_number ? 'This version is unavailable for preview.'
          : 'Preview is unavailable. Re-upload this document to enable preview.',
      });
    }

    const filePath = storedDocumentPath(document.storage_key);
    await fs.access(filePath);
    if (document.file_type !== 'pdf' || !canViewPersonalData(req.user)) {
      const contentType = DOCUMENT_MIME_TYPES[document.file_type];
      if (!contentType) {
        return res.status(415).json({ error: 'Preview is not supported for this file type' });
      }
      const form = new FORM_DATA();
      form.append('file', await fs.readFile(filePath), {
        filename: document.filename,
        contentType,
      });
      const response = await axios.post(`${AI_SERVICE_URL}/preview`, form, {
        headers: { ...form.getHeaders(), ...AI_SERVICE_HEADERS },
        timeout: 60 * 1000,
      });
      await audit.log(req, 'document.preview', resource, { page: null });
      res.set('Cache-Control', 'private, no-store');
      return res.json(!canViewPersonalData(req.user) ? maskPersonalPayload(response.data) : response.data);
    }

    const safeFilename = document.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeFilename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.sendFile(filePath, (err) => {
      if (!err) {
        void audit.log(req, 'document.preview', resource, { page: null });
      } else {
        logInternalError('[ai] PDF preview transfer failed', err);
        if (!res.headersSent) {
          res.status(err.statusCode === 404 ? 404 : 500).json({
            error: 'Failed to load PDF preview',
          });
        }
      }
    });
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({
        error: 'Preview is unavailable. Re-upload this document to enable preview.',
      });
    }
    logInternalError('[ai] document preview failed', err);
    res.status(err.response ? 422 : 502).json({ error: 'Failed to generate document preview' });
  }
}

async function querySpreadsheet(req, res) {
  if (!canViewPersonalData(req.user)) {
    return res.status(403).json({ error: 'Permission to view unmasked document data is required.' });
  }
  const { sheet, sql, version_number: edition } = req.body || {};
  if ((sheet != null && (typeof sheet !== 'string' || sheet.length > 255 || sheet.includes('\0'))) ||
      (sql != null && (typeof sql !== 'string' || !sql.trim() || sql.length > 4000 || sql.includes('\0'))) ||
      (edition != null && (!Number.isSafeInteger(edition) || edition < 1)) ||
      (sql != null && edition == null)) {
    return res.status(400).json({ error: 'Select a sheet and its current document edition, then enter one SELECT query.' });
  }

  try {
    const document = await prisma.document.findFirst({
      where: {
        ...documentAccessWhere(req.user), id: req.params.id, status: 'Indexed', storage_key: { not: null },
        file_type: { in: ['csv', 'xlsx'] },
      },
      select: { id: true, filename: true, file_type: true, storage_key: true, access_version: true, version_number: true },
    });
    if (!document) return res.status(404).json({ error: 'No retained CSV or XLSX is available for this document.' });
    if (edition != null && edition !== document.version_number) {
      return res.status(409).json({ error: 'The spreadsheet edition changed. Reload it before querying.' });
    }

    const filePath = storedDocumentPath(document.storage_key);
    if ((await fs.stat(filePath)).size > 10 * 1024 * 1024) {
      return res.status(413).json({ error: 'Spreadsheet queries support files up to 10 MiB.' });
    }
    const form = new FORM_DATA();
    form.append('file', await fs.readFile(filePath), {
      filename: document.filename,
      contentType: DOCUMENT_MIME_TYPES[document.file_type],
    });
    if (sheet) form.append('sheet', sheet);
    if (sql != null) form.append('sql', sql);
    const { data } = await axios.post(`${AI_SERVICE_URL}/spreadsheet/query`, form, {
      headers: { ...form.getHeaders(), ...AI_SERVICE_HEADERS },
    });

    const [current] = await currentAskDocumentAccess(req.user, [document.id], { requirePersonalData: true });
    if (current?.access_version !== document.access_version || current?.version_number !== document.version_number) {
      return res.status(409).json({ error: 'Document access or its edition changed. Reload the spreadsheet.' });
    }
    res.set('Cache-Control', 'private, no-store').json({ ...data, version_number: document.version_number });
    if (sql != null) await audit.log(req, 'document.spreadsheet_query', { type: 'document', id: document.id }, {});
    return;
  } catch (error) {
    if (error.code === 'ENOENT') return res.status(404).json({ error: 'The spreadsheet source file is unavailable.' });
    if (error.response?.status === 422 && typeof error.response.data?.detail === 'string') {
      return res.status(422).json({ error: error.response.data.detail });
    }
    logInternalError('[ai] spreadsheet query failed', error, error.response?.status);
    return res.status(502).json({ error: 'Could not query the spreadsheet.' });
  }
}

// --- Serve a rendered page image (visual citations for scanned PDFs) ---

// Standard UUID — also guarantees the image filename built below can never
// traverse outside the visual storage directory.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getDocumentPageImage(req, res) {
  const { id, page_num: pageParam } = req.params;
  const pageNum = Number(pageParam);
  const edition = previewEditionWhere(req.query?.version);
  if (!edition) return res.status(400).json({ error: 'Invalid document version' });
  if (!canViewPersonalData(req.user)) {
    return res.status(403).json({ error: 'Page images require permission to view personal data. Use the text citation instead.' });
  }
  if (!UUID_RE.test(id) || !Number.isInteger(pageNum) || pageNum < 1) {
    return res.status(400).json({ error: 'Invalid document id or page number' });
  }

  try {
    const document = await prisma.document.findFirst({
      where: {
        id,
        ...documentAccessWhere(req.user),
        ...edition,
      },
      select: { id: true, index_version: true, filename: true, file_type: true, storage_key: true },
    });
    if (!document) {
      return res.status(404).json({
        error: edition.version_number ? 'This version is unavailable for preview.' : 'Document not found',
      });
    }

    const version = document.index_version;
    const imagePath = path.join(
      UPLOAD_STORAGE_DIR,
      'visual',
      `${id}${version ? `_${version}` : ''}_page${pageNum}.jpg`
    );
    try {
      await fs.access(imagePath);
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.sendFile(imagePath, (err) => {
        if (!err) {
          void audit.log(req, 'document.page_image', { type: 'document', id }, { page: pageNum });
        } else if (!res.headersSent) {
          res.status(err.statusCode === 404 ? 404 : 500).json({ error: 'Failed to load page image' });
        }
      });
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }

    if (document.file_type !== 'pdf' || !document.storage_key) {
      return res.status(404).json({ error: 'No rendered page image for this document/page.' });
    }
    const form = new FORM_DATA();
    form.append('file', await fs.readFile(storedDocumentPath(document.storage_key)), {
      filename: document.filename,
      contentType: DOCUMENT_MIME_TYPES.pdf,
    });
    form.append('page_num', String(pageNum));
    const response = await axios.post(`${AI_SERVICE_URL}/preview/pdf-page-image`, form, {
      headers: { ...form.getHeaders(), ...AI_SERVICE_HEADERS },
      responseType: 'arraybuffer',
      timeout: 60 * 1000,
    });
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    void audit.log(req, 'document.page_image', { type: 'document', id }, { page: pageNum });
    return res.send(Buffer.from(response.data));
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({
        error:
          'No rendered page image for this document/page. Page images only exist for scanned PDFs processed by the visual pipeline.',
      });
    }
    logInternalError('[ai] page image failed', err);
    res.status(500).json({ error: 'Failed to load page image' });
  }
}

async function deleteDocumentPageImages(documentId, shouldDelete = () => true) {
  const visualDir = path.join(UPLOAD_STORAGE_DIR, 'visual');
  let entries;
  try {
    entries = await fs.readdir(visualDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }

  const prefix = `${documentId}_`;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith(prefix)) continue;
    const match = /^(?:([0-9a-f-]+)_)?page\d+\.jpg$/i.exec(entry.name.slice(prefix.length));
    if (!match || (match[1] && !UUID_RE.test(match[1])) || !shouldDelete(match[1])) continue;

    try {
      await fs.unlink(path.join(visualDir, entry.name));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

async function hasReadableLegacyPoints(user, id) {
  const filter = {
    must: [{ key: 'document_id', match: { value: id } }, ...qdrantAccessFilter(user).must],
    must_not: [{ key: 'index_pending', match: { value: true } }],
  };
  for (const collection of DOCUMENT_VECTOR_COLLECTIONS) {
    try {
      const { data } = await axios.post(
        `${QDRANT_URL}/collections/${collection}/points/scroll`,
        { filter, limit: 1, with_payload: false, with_vector: false },
        { timeout: 5000 }
      );
      if (data.result.points.length) return true;
    } catch (err) {
      if (err.response?.status !== 404) throw err;
    }
  }
  return false;
}

async function removeConnectorDocument(user, sourceId, id) {
  if (!user.is_owner && !user.permissions.includes('documents:delete')) return false;
  const root = 'Connector ' + sourceId;
  const access = {
    AND: [documentAccessWhere(user, { ignoreSourceAcl: true }), {
      uploaded_by: user.user_id,
      OR: [{ source_acl_source_id: null }, { source_acl_source_id: sourceId }],
      folder: { OR: [{ relative_path: root }, { relative_path: { startsWith: root + '/' } }] },
    }],
  };
  const document = await prisma.document.findFirst({ where: { id, ...access }, include: documentStorageRelations });
  if (!document) return !await prisma.document.findUnique({ where: { id }, select: { id: true } });
  if (document.status === 'Processing') return false;
  const scope = documentIndexScopeKey(user, id);
  const changed = await prisma.$transaction(async (db) => {
    const removed = await db.document.deleteMany({
      where: { id, ...access, access_version: document.access_version, status: { not: 'Processing' } },
    });
    if (!removed.count) return false;
    await queueDocumentIndexOperation(db, scope, 'Delete', documentStorageKeys(document));
    return true;
  });
  if (changed) await audit.log({ user }, 'document.delete', { type: 'document', id }, { connector_id: sourceId });
  return changed;
}

async function deleteDocument(req, res) {
  const { id } = req.params;
  const scope = documentIndexScopeKey(req.user, id);
  const access = documentAccessWhere(req.user, { includeApprovedRequests: false });
  try {
    const document = await prisma.document.findFirst({
      where: { id, ...access },
      include: documentStorageRelations,
    });
    if (document?.status === 'Processing') {
      return res.status(409).json({ error: 'Wait for processing to finish before deleting this document' });
    }

    if (document) {
      const storageKeys = documentStorageKeys(document);
      const deleted = await prisma.$transaction(async (db) => {
        const removed = await db.document.deleteMany({
          where: { id, ...access, access_version: document.access_version, status: { not: 'Processing' } },
        });
        if (!removed.count) return false;
        await db.connectorFile.updateMany({
          where: { document_id: id },
          data: { suppressed: true },
        });
        await queueDocumentIndexOperation(db, scope, 'Delete', storageKeys);
        return true;
      });
      if (!deleted) return res.status(409).json({ error: 'Document changed. Reload the document and try again.' });
    } else {
      const saved = await prisma.document.findUnique({ where: { id }, select: { id: true } });
      if (saved || !await hasReadableLegacyPoints(req.user, id)) {
        return res.status(404).json({ error: 'Document not found' });
      }
      // A retry against stale legacy points must preserve any queued source-file cleanup.
      const created = await prisma.documentIndexOperation.createMany({
        data: { ...scope, kind: 'Delete', revision: randomUUID() },
        skipDuplicates: true,
      });
      if (!created.count) return res.status(404).json({ error: 'Document not found' });
    }

    await audit.log(req, 'document.delete', { type: 'document', id, label: document?.filename });
    const synced = await syncDocumentIndex(scope);
    if (!synced) res.status(202);
    return res.json({
      message: 'Document deleted', id, ...(!synced && { index_sync_pending: true }),
    });
  } catch (err) {
    logInternalError('[ai] /documents/:id delete failed', err);
    return res.status(500).json({ error: 'Failed to delete document' });
  }
}

async function getUploadQueueStatus(req, res) {
  const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',') : [];
  if (!ids.length || ids.length > 100 || ids.some((id) => !/^[\w-]{1,100}$/.test(id))) {
    return res.status(400).json({ error: 'Provide up to 100 valid document IDs.' });
  }
  try {
    const documents = await prisma.document.findMany({
      where: {
        ...documentAccessWhere(req.user, { manageAccess: true }),
        uploaded_by: req.user.user_id,
        id: { in: [...new Set(ids)] },
      },
      select: { id: true, status: true, progress: true, stage: true, ingestion_job: { select: { status: true } } },
    });
    return res.set('Cache-Control', 'no-store').json({ documents });
  } catch (error) {
    logInternalError('[ai] upload queue status failed', error);
    return res.status(500).json({ error: 'Could not load indexing status.' });
  }
}

async function updateDocumentProgress(req, res) {
  const { id } = req.params;
  const { stage, progress, chunk_count: chunkCount } = req.body;

  if (
    typeof stage !== 'string' ||
    stage.length > 120 ||
    !Number.isInteger(progress) ||
    progress < 0 ||
    progress > 99 ||
    (chunkCount !== undefined && (!Number.isInteger(chunkCount) || chunkCount < 0))
  ) {
    return res.status(400).json({ error: 'Invalid document progress update' });
  }

  try {
    const result = await prisma.document.updateMany({
      where: {
        id,
        ...documentAccessWhere(req.user, { includeApprovedRequests: false }),
        status: 'Processing',
        ingestion_job: { is: null },
      },
      data: { stage, progress, ...(chunkCount === undefined ? {} : { chunk_count: chunkCount }) },
    });

    if (!result.count) {
      return res.status(404).json({ error: 'Processing document not found' });
    }
    res.json({ updated: true });
  } catch (err) {
    logInternalError('[ai] document progress update failed', err);
    res.status(500).json({ error: 'Failed to update document progress' });
  }
}

async function updateIngestionProgress(req, res) {
  if (!hasIngestionServiceKey(req)) {
    return res.status(401).json({ error: 'Invalid service key' });
  }

  const { id } = req.params;
  const { attempt, stage, progress } = req.body || {};
  if (typeof attempt !== 'string' || !attempt || typeof stage !== 'string' || stage.length > 120
      || !Number.isInteger(progress) || progress < 0 || progress > 99) {
    return res.status(400).json({ error: 'Invalid document progress update' });
  }

  try {
    const updated = await prisma.$transaction(async (db) => {
      const leased = await db.documentIngestJob.updateMany({
        where: currentLease(id, attempt), data: { lease_id: attempt },
      });
      if (!leased.count) return false;
      await db.document.update({ where: { id }, data: { stage, progress } });
      return true;
    });
    if (!updated) return res.status(409).json({ error: 'Indexing attempt is no longer active' });
    return res.json({ updated: true });
  } catch (err) {
    logInternalError('[ai] ingestion progress update failed', err);
    return res.status(500).json({ error: 'Failed to update document progress' });
  }
}

module.exports = {
  relatedDocuments,
  extractTable,
  health,
  hasIngestionServiceKey,
  compareFiles,
  ask,
  authorizeDocumentContext,
  documentIndexScope,
  askSql,
  classifyAskRoute,
  updateAskProgress,
  getAskProgress,
  listAnswerHistory,
  clearAnswerHistory,
  ingest,
  ingestDocument,
  listDrafts,
  downloadDraft,
  transitionDraft,
  deleteDraft,
  removeConnectorDocument,
  validateAllowedRoleIds,
  reindexDocument,
  nextDocumentIngestion,
  nextDocumentIndexOperation,
  updateIngestionProgress,
  listDocuments,
  previewDocument,
  querySpreadsheet,
  getDocumentPageImage,
  getUploadQueueStatus,
  updateDocumentProgress,
  deleteDocument,
  deleteDocumentFolder,
  updateDocumentAccess,
  listDocumentFolders,
  updateDocumentFolderAccess,
};
