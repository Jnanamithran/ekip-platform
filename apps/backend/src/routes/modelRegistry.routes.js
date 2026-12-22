const express = require('express');
const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { encryptToken } = require('../utils/integrationSecurity');
const { aiUrl, aiHeaders, workspaceScope, providerLocation, publicProvider, wireProvider } = require('../services/modelRegistry');
const { validateSearchConfig, publicSearchConfig } = require('../services/webSearch');
const audit = require('../utils/audit');

const router = express.Router();
const db = new PrismaClient();

router.use(authenticate, requirePermission('workspace:manage'), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const where = workspaceScope(req.user);
    const [providers, models, search] = await Promise.all([
      db.modelProvider.findMany({ where, orderBy: { name: 'asc' } }),
      db.modelConfig.findMany({ where, orderBy: { display_name: 'asc' } }),
      db.webSearchConfig.findFirst({ where }),
    ]);
    return res.json({ providers: providers.map(publicProvider), models, search: publicSearchConfig(search) });
  } catch (error) { return next(error); }
});

async function saveProvider(req, res, next) {
  const { name, type, base_url, api_key, is_enabled = false } = req.body || {};
  const location = providerLocation(type, base_url);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || !location ||
      typeof is_enabled !== 'boolean' ||
      (api_key != null && (typeof api_key !== 'string' || api_key.length > 4096 || /\p{Cc}/u.test(api_key)))) {
    return res.status(400).json({ error: 'Enter a supported provider and a deployment-approved URL.' });
  }
  try {
    const where = { ...workspaceScope(req.user), id: req.params.id };
    const prior = req.params.id ? await db.modelProvider.findFirst({ where }) : null;
    if (req.params.id && !prior) return res.sendStatus(404);
    if (prior && (prior.type !== type || prior.base_url !== location.base_url) && prior.api_key_encrypted && api_key === undefined) {
      return res.status(400).json({ error: 'Enter a key for the new endpoint or explicitly clear the old key.' });
    }
    const key = api_key?.trim();
    const data = { name: name.trim(), type, ...location, is_enabled,
      ...(api_key !== undefined && { api_key_encrypted: key ? encryptToken(key) : null, api_key_last4: key?.slice(-4) || null }),
    };
    const saved = prior
      ? await db.modelProvider.update({ where: { id: prior.id }, data })
      : await db.modelProvider.create({ data: { ...data, workspace_id: req.user.workspace_id } });
    await audit.log(req, prior ? 'update' : 'create', { type: 'model_provider', id: saved.id },
      { credential_changed: api_key !== undefined });
    return res.status(prior ? 200 : 201).json(publicProvider(saved));
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'A provider already uses this name.' });
    return next(error);
  }
}
router.post('/providers', saveProvider);
router.put('/providers/:id', saveProvider);

router.post('/providers/:id/probe', async (req, res, next) => {
  const where = { ...workspaceScope(req.user), id: req.params.id };
  try {
    const provider = await db.modelProvider.findFirst({ where });
    if (!provider) return res.sendStatus(404);
    const start = Date.now();
    let result;
    try {
      const response = await axios.post(aiUrl() + '/model-providers/probe', {
        provider: wireProvider(provider),
        ...(typeof req.body?.pull === 'string' && { pull: req.body.pull }),
      }, { headers: aiHeaders(), timeout: typeof req.body?.pull === 'string' ? 600000 : 15000 });
      result = response.data;
    } catch {
      await db.modelProvider.updateMany({ where, data: { last_health_status: 'error', last_checked_at: new Date() } });
      return res.status(502).json({ error: 'Provider probe failed. Check the endpoint, credentials, and network policy.' });
    }
    await db.modelProvider.updateMany({ where, data: { last_health_status: 'healthy', last_checked_at: new Date() } });
    await audit.log(req, req.body?.pull ? 'model.pull' : 'model.probe', { type: 'model_provider', id: provider.id });
    return res.json({ ...result, latency_ms: Date.now() - start });
  } catch (error) { return next(error); }
});

const flags = ['supports_vision', 'supports_tools', 'supports_thinking', 'supports_web_search',
  'is_enabled', 'is_default', 'is_fallback', 'allow_restricted_docs'];

async function saveModel(req, res, next) {
  const { provider_id, model_id, display_name, context_window = 4096, allowed_role_ids = [],
    description = '', hardware_notes = '', max_tokens_per_day = null, rate_limit_rpm = null } = req.body || {};
  if (typeof provider_id !== 'string' || typeof model_id !== 'string' || !/^[\w.:/-]{1,180}$/.test(model_id) ||
      typeof display_name !== 'string' || !display_name.trim() || display_name.length > 100 ||
      !Number.isInteger(context_window) || context_window < 1024 || context_window > 2000000 ||
      typeof description !== 'string' || description.length > 1000 ||
      typeof hardware_notes !== 'string' || hardware_notes.length > 500 ||
      !Array.isArray(allowed_role_ids) || allowed_role_ids.length > 100 ||
      allowed_role_ids.some((id) => typeof id !== 'string') || new Set(allowed_role_ids).size !== allowed_role_ids.length ||
      [max_tokens_per_day, rate_limit_rpm].some((n) => n != null && (!Number.isInteger(n) || n < 1 || n > 100000000)) ||
      flags.some((key) => req.body[key] !== undefined && typeof req.body[key] !== 'boolean')) {
    return res.status(400).json({ error: 'Enter a model ID, display name, and valid model limits.' });
  }
  try {
    const scope = workspaceScope(req.user);
    const data = { provider_id, model_id, display_name: display_name.trim(), context_window,
      allowed_role_ids, description, hardware_notes, max_tokens_per_day, rate_limit_rpm,
      ...Object.fromEntries(flags.filter((key) => req.body[key] !== undefined).map((key) => [key, req.body[key]])),
    };
    if (data.is_enabled === false) { data.is_default = false; data.is_fallback = false; }
    const saved = await db.$transaction(async (transaction) => {
      const provider = await transaction.modelProvider.findFirst({
        where: { ...scope, id: provider_id }, select: { id: true, is_external: true },
      });
      if (!provider) return null;
      if (data.is_fallback && (provider.is_external || max_tokens_per_day || rate_limit_rpm)) {
        const error = new Error('Choose a local model without a per-user budget as the workspace fallback.');
        error.code = 'INVALID_MODEL_FALLBACK';
        throw error;
      }
      const roles = await transaction.organizationRole.count({ where: { org_id: req.user.org_id, id: { in: allowed_role_ids } } });
      if (roles !== allowed_role_ids.length) return null;
      const prior = req.params.id
        ? await transaction.modelConfig.findFirst({ where: { ...scope, id: req.params.id }, select: { id: true } }) : null;
      if (req.params.id && !prior) return null;
      for (const key of ['is_default', 'is_fallback']) {
        if (data[key]) await transaction.modelConfig.updateMany({ where: { ...scope, [key]: true }, data: { [key]: false } });
      }
      return prior ? transaction.modelConfig.update({ where: { id: prior.id }, data })
        : transaction.modelConfig.create({ data: { ...data, workspace_id: req.user.workspace_id } });
    }, { isolationLevel: 'Serializable' });
    if (!saved) return res.status(404).json({ error: 'Model, provider, or roles are unavailable in this workspace.' });
    await audit.log(req, req.params.id ? 'update' : 'create', { type: 'model_config', id: saved.id });
    return res.status(req.params.id ? 200 : 201).json(saved);
  } catch (error) {
    if (error.code === 'INVALID_MODEL_FALLBACK') return res.status(400).json({ error: error.message });
    if (['P2002', 'P2034'].includes(error.code)) return res.status(409).json({ error: 'Model configuration changed or already exists.' });
    return next(error);
  }
}
router.post('/models', saveModel);
router.put('/models/:id', saveModel);

for (const [path, table] of [['providers', 'modelProvider'], ['models', 'modelConfig']]) {
  router.delete('/' + path + '/:id', async (req, res, next) => {
    try {
      const changed = await db[table].deleteMany({ where: { ...workspaceScope(req.user), id: req.params.id } });
      if (!changed.count) return res.sendStatus(404);
      await audit.log(req, 'delete', { type: table, id: req.params.id });
      return res.sendStatus(204);
    } catch (error) { return next(error); }
  });
}

router.put('/web-search', async (req, res, next) => {
  try {
    const { workspace_id, org_id } = req.user;
    const prior = await db.webSearchConfig.findFirst({ where: workspaceScope(req.user) });
    const data = validateSearchConfig(req.body, prior);
    if (!data) return res.status(400).json({ error: 'Provide a supported search provider, credentials, and allowed roles.' });
    const roles = await db.organizationRole.count({ where: { org_id, id: { in: data.allowed_role_ids } } });
    if (roles !== data.allowed_role_ids.length) return res.status(400).json({ error: 'Choose roles from this organization.' });
    const saved = await db.webSearchConfig.upsert({
      where: { workspace_id }, create: { ...data, workspace_id }, update: data,
    });
    await audit.log(req, 'update', { type: 'web_search', id: workspace_id }, { credential_changed: req.body.api_key !== undefined });
    return res.json(publicSearchConfig(saved));
  } catch (error) { return next(error); }
});

router.post('/ollama/pull', async (req, res) => {
  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  if (!/^[a-zA-Z0-9._:/-]{1,120}$/.test(model)) {
    return res.status(400).json({ error: 'Enter a valid Ollama model tag (for example, qwen2.5:14b).' });
  }

  const ollamaUrl = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, '');
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  const send = (payload) => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  try {
    const upstream = await fetch(`${ollamaUrl}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: model, stream: true }),
      signal: controller.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '');
      send({ error: text || `Ollama returned HTTP ${upstream.status}` });
      return res.end();
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const event = JSON.parse(trimmed);
          send(event);
        } catch {
          // ignore partial JSON line
        }
      }
    }

    if (buffer.trim()) {
      try {
        send(JSON.parse(buffer.trim()));
      } catch {
        // ignore trailing fragment
      }
    }

    await audit.log(req, 'model.pull', { type: 'ollama_model', id: model }).catch(() => {});
    send({ done: true, status: 'success' });
    return res.end();
  } catch (error) {
    if (error.name !== 'AbortError') {
      send({ error: error.message || 'Could not reach Ollama to pull model.' });
    }
    return res.end();
  }
});

module.exports = router;
