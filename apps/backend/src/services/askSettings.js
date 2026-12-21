const { documentAccessWhere } = require('./documentAuthorization');
const { selectedModel, workspaceScope, reserveModelUsage } = require('./modelRegistry');
const { sanitizeQuery, searchCapability, searchWeb } = require('./webSearch');
const { connectorScope } = require('./connectorScope');
const audit = require('../utils/audit');

const id = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const list = (value) => Array.isArray(value) && value.length <= 30 && value.every(id) && new Set(value).size === value.length;

class AskSettingsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function askSettings(db, req, signal) {
  const body = req.body || {};
  if (!body.interactive && body.modelId === undefined && body.webSearchEnabled !== true &&
      body.internalSearch === undefined && body.sourceScope === undefined && body.projectId === undefined) return null;
  const { modelId, internalSearch = true, webSearchEnabled = false, sourceScope = {}, projectId, thinking = false } = body;
  if ([internalSearch, webSearchEnabled, thinking].some((value) => typeof value !== 'boolean') ||
      (projectId != null && !id(projectId)) ||
      (modelId != null && (typeof modelId !== 'string' || !/^[\w.:/-]{1,200}$/.test(modelId))) ||
      !sourceScope || typeof sourceScope !== 'object' || Array.isArray(sourceScope) ||
      ['documentIds', 'connectorIds', 'departmentIds'].some((key) => sourceScope[key] !== undefined && !list(sourceScope[key])) ||
      (sourceScope.asOf && (typeof sourceScope.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(sourceScope.asOf)))) {
    throw new AskSettingsError(400, 'INVALID_ASK_SETTINGS', 'Choose valid search sources and a model.');
  }
  const user = req.user;
  const workspace_id = user.workspace_id;
  const where = { ...workspaceScope(user), OR: [{ owner_id: user.user_id }, { is_shared: true }] };
  let resolvedProjectId = projectId;
  if (body.conversation_id && id(body.conversation_id)) {
    const conversation = await db.aiConversation.findFirst({
      where: { id: body.conversation_id, user_id: user.user_id, workspace_id, org_id: user.org_id },
      select: { project_id: true },
    });
    if (!conversation) throw new AskSettingsError(404, 'CHAT_UNAVAILABLE', 'Chat not found in this workspace.');
    resolvedProjectId = conversation.project_id;
  }
  const [preferences, project, config] = await Promise.all([
    db.userPreference.findUnique({ where: { user_id_workspace_id: { user_id: user.user_id, workspace_id } } }),
    resolvedProjectId ? db.chatProject.findFirst({ where: { ...where, id: resolvedProjectId } }) : null,
    webSearchEnabled ? db.webSearchConfig.findFirst({ where: workspaceScope(user) }) : null,
  ]);
  if (projectId && !body.conversation_id && !project) throw new AskSettingsError(404, 'PROJECT_UNAVAILABLE', 'Project is unavailable.');
  const preferred = modelId || project?.default_model_id || project?.default_local_model ||
    preferences?.default_model_id || preferences?.default_local_model;
  let model = await selectedModel(db, user, preferred);
  if (modelId && !model) throw new AskSettingsError(403, 'MODEL_UNAVAILABLE', 'The selected model is unavailable for your role.');
  if (!model && preferred) model = await selectedModel(db, user);
  if (webSearchEnabled && !searchCapability(config, user, model).enabled) {
    throw new AskSettingsError(403, 'WEB_SEARCH_UNAVAILABLE', searchCapability(config, user, model).reason);
  }
  if (internalSearch && model?.external && !model.allowRestrictedDocs) {
    throw new AskSettingsError(403, 'DLP_DOCUMENTS_BLOCKED', 'Workspace policy prevents this external model from receiving internal excerpts.');
  }
  const documentIds = sourceScope.documentIds ?? (project?.document_ids.length ? project.document_ids : undefined);
  const connectorIds = sourceScope.connectorIds ?? (project?.connector_ids.length ? project.connector_ids : undefined);
  const departments = sourceScope.departmentIds;
  let scope;
  if (internalSearch && (documentIds || connectorIds || departments)) {
    const ids = new Set(documentIds || []);
    if (connectorIds?.length) {
      const allowed = await db.connectorSource.findMany({ where: { ...connectorScope(user), id: { in: connectorIds } }, select: { id: true } });
      if (sourceScope.connectorIds && allowed.length !== connectorIds.length) {
        throw new AskSettingsError(403, 'ACCESS_DENY', 'A selected connector is unavailable.');
      }
      const files = await db.connectorFile.findMany({
        where: { source_id: { in: allowed.map((source) => source.id) } }, select: { document_id: true }, take: 1001,
      });
      for (const file of files) ids.add(file.document_id);
    }
    const filters = [documentAccessWhere(user)];
    if (departments) filters.push({ department_id: { in: departments } });
    if (documentIds || connectorIds) filters.push({ id: { in: [...ids] } });
    const rows = await db.document.findMany({ where: { AND: filters }, select: { id: true }, take: 1001 });
    if (rows.length > 1000) throw new AskSettingsError(400, 'SCOPE_LIMIT', 'Narrow the scope to 1,000 documents.');
    scope = rows.map((row) => row.id);
  }
  let webSources;
  const native = webSearchEnabled && ['NONE', 'PROVIDER_NATIVE'].includes(config?.provider);
  if (!await reserveModelUsage(db, model, native)) {
    throw new AskSettingsError(429, 'MODEL_BUDGET_EXHAUSTED', 'This model reached its workspace rate or token budget.');
  }
  if (webSearchEnabled) {
    try {
      webSources = await searchWeb(config, model, body.query, signal);
      await audit.log(req, 'model.egress', { type: 'web_search' }, { provider: config.provider, result_count: webSources.length });
    } catch {
      throw new AskSettingsError(502, 'WEB_SEARCH_FAILED', 'The configured web search provider could not complete the request.');
    }
  }
  if (model?.external) await audit.log(req, 'model.egress', { type: 'model_config', id: model.id },
    { provider: model.wire.type, includes_internal_context: internalSearch });
  const candidate = await selectedModel(db, user, null, true);
  const fallback = candidate && !candidate.external && candidate.id !== model?.id &&
    !candidate.maxTokensPerDay && !candidate.rateLimitRpm ? candidate.wire : null;
  const question = model?.external && !internalSearch ? sanitizeQuery(body.query) : body.query;
  const query = sourceScope.asOf && internalSearch ? question.slice(0, 1980) + ' as of ' + sourceScope.asOf : question;
  if (!query.trim()) throw new AskSettingsError(400, 'EMPTY_QUERY', 'Enter a question after removing personal details.');
  return { model, fallback, query, scope, projectId: project?.id, assistantId: project?.default_assistant_id, webSources,
    internalSearch, thinking: thinking && Boolean(model?.thinking || model?.legacy?.startsWith('qwen3')),
    instructions: model?.external ? sanitizeQuery(preferences?.personal_instructions || '') : preferences?.personal_instructions || '' };
}

module.exports = { askSettings, AskSettingsError };
