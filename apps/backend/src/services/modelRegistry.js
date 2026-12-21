const axios = require('axios');
const { isIP } = require('node:net');
const { decryptToken } = require('../utils/integrationSecurity');

const CLOUD_ORIGINS = Object.freeze({
  OPENAI: 'https://api.openai.com/v1',
  GEMINI: 'https://generativelanguage.googleapis.com/v1beta/openai',
  ANTHROPIC: 'https://api.anthropic.com/v1',
});
const localOrigins = () => new Set(['http://ollama:11434', 'http://llm-queue:11435',
  'http://localhost:11434', 'http://127.0.0.1:11434', 'http://host.docker.internal:11434',
  ...String(process.env.EKIP_LOCAL_MODEL_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean)]);
const offline = () => ['1', 'true', 'yes'].includes(String(process.env.EKIP_OFFLINE || '').toLowerCase());
const providerEnabled = (provider) => provider.is_enabled && (!offline() || !provider.is_external);
const aiUrl = () => (process.env.AI_SERVICE_URL || 'http://localhost:8000').replace(/\/$/, '');
const aiHeaders = () => ({ 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY || '' });

function providerLocation(type, input) {
  if (Object.hasOwn(CLOUD_ORIGINS, type)) {
    return { base_url: CLOUD_ORIGINS[type], is_external: true };
  }
  if (!['OLLAMA', 'OPENAI_COMPATIBLE'].includes(type) || typeof input !== 'string' || input.length > 400) return null;
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
        !['/', '/v1', '/v1/'].includes(url.pathname) || (type === 'OLLAMA' && url.pathname !== '/')) return null;
    if (url.hostname === 'metadata.google.internal' || isIP(url.hostname.replace(/^\[|\]$/g, '')) === 6 ||
        /^(?:169\.254\.|0\.|100\.100\.100\.200$)/.test(url.hostname)) return null;
    const local = localOrigins().has(url.origin);
    const external = new Set(String(process.env.EKIP_EXTERNAL_MODEL_ORIGINS || '').split(',').map((value) => value.trim()));
    if (!local && (url.protocol !== 'https:' || !external.has(url.origin))) return null;
    return { base_url: url.origin + (type === 'OPENAI_COMPATIBLE' ? '/v1' : ''), is_external: !local };
  } catch {
    return null;
  }
}

const workspaceScope = (user) => ({ workspace_id: user.workspace_id, workspace: { org_id: user.org_id } });
const roleAllowed = (roles, user) => !roles.length || roles.includes(user.role_id);
const modelChoice = (model) => ({
  id: model.id, modelId: model.model_id, name: model.display_name, provider: model.provider.name,
  providerType: model.provider.type, external: model.provider.is_external, contextWindow: model.context_window,
  vision: model.supports_vision, tools: model.supports_tools, thinking: model.supports_thinking,
  webSearch: model.supports_web_search, isDefault: model.is_default,
  allowRestrictedDocs: model.allow_restricted_docs,
});

let installed;
async function localModels() {
  if (installed?.expires > Date.now()) return installed.promise;
  const promise = axios.get(aiUrl() + '/models', { timeout: 1500, headers: aiHeaders() })
    .then(({ data }) => (data.models || []).filter((model) => model.approved).map(({ name, config }) => ({
      id: 'local:' + name, modelId: name, name, provider: 'Ollama', providerType: 'OLLAMA',
      external: false, contextWindow: config?.num_ctx || 4096, thinking: name.startsWith('qwen3'),
    })))
    .catch(() => []);
  installed = { expires: Date.now() + 10000, promise };
  return promise;
}

async function availableModels(db, user) {
  const [models, local] = await Promise.all([
    db.modelConfig.findMany({
      where: workspaceScope(user),
      include: { provider: true }, orderBy: [{ is_default: 'desc' }, { display_name: 'asc' }],
    }),
    localModels(),
  ]);
  return [...models.filter((model) => model.is_enabled && providerEnabled(model.provider) &&
      model.provider.workspace_id === user.workspace_id && roleAllowed(model.allowed_role_ids, user))
    .map(modelChoice), ...local.filter((model) => !models.some((entry) =>
      entry.provider.type === 'OLLAMA' && !entry.provider.is_external && entry.model_id === model.modelId))];
}

async function selectedModel(db, user, id, fallback = false) {
  if (id?.startsWith('local:')) {
    const choices = await availableModels(db, user);
    const approved = choices.find((choice) => choice.id === id);
    return approved ? { legacy: approved.modelId, external: false } : null;
  }
  const config = await db.modelConfig.findFirst({
    where: { ...workspaceScope(user), is_enabled: true, ...(id ? { id } : fallback ? { is_fallback: true } : { is_default: true }) },
    include: { provider: true },
  });
  if (!config || config.provider.workspace_id !== user.workspace_id ||
      !providerEnabled(config.provider) || !roleAllowed(config.allowed_role_ids, user)) return null;
  return {
    id: config.id,
    external: config.provider.is_external,
    allowRestrictedDocs: config.allow_restricted_docs,
    thinking: config.supports_thinking,
    maxTokensPerDay: config.max_tokens_per_day,
    rateLimitRpm: config.rate_limit_rpm,
    wire: {
      ...wireProvider(config.provider), model_id: config.model_id, context_window: config.context_window,
    },
  };
}

async function reserveModelUsage(db, model, nativeSearch) {
  if (!model?.id || (!model.maxTokensPerDay && !model.rateLimitRpm)) return true;
  const now = Date.now();
  const reservations = [
    ['minute', 60000, model.rateLimitRpm, nativeSearch ? 2 : 1],
    ['day', 86400000, model.maxTokensPerDay, Math.min(4096, model.wire.context_window) + (nativeSearch ? 1024 : 512)],
  ];
  const exhausted = new Error('Model budget exhausted');
  try {
    await db.$transaction(async (tx) => {
      for (const [bucket, window, max, amount] of reservations) {
        if (!max) continue;
        const key = { model_id: model.id, bucket, started_at: new Date(Math.floor(now / window) * window) };
        await tx.modelUsage.upsert({ where: { model_id_bucket_started_at: key }, create: key, update: {} });
        const update = await tx.modelUsage.updateMany({
          where: { ...key, consumed: { lte: max - amount } }, data: { consumed: { increment: amount } },
        });
        if (!update.count) throw exhausted;
      }
      await tx.modelUsage.deleteMany({ where: { model_id: model.id, started_at: { lt: new Date(now - 2 * 86400000) } } });
    });
    return true;
  } catch (error) {
    if (error === exhausted) return false;
    throw error;
  }
}

function wireProvider(provider) {
  const location = providerLocation(provider.type, provider.base_url);
  if (!location || location.base_url !== provider.base_url ||
      location.is_external !== provider.is_external || (offline() && provider.is_external)) {
    throw new Error('Provider is unavailable under the deployment network policy');
  }
  return { type: provider.type, base_url: provider.base_url, external: provider.is_external,
    ...(provider.api_key_encrypted && { api_key: decryptToken(provider.api_key_encrypted) }) };
}

function publicProvider({ api_key_encrypted, api_key_last4, ...provider }) {
  return { ...provider, hasApiKey: Boolean(api_key_encrypted), apiKeyLast4: api_key_last4 || null };
}

module.exports = {
  aiUrl, aiHeaders, offline, workspaceScope, roleAllowed, providerLocation,
  publicProvider, wireProvider, availableModels, selectedModel, reserveModelUsage,
};
