const express = require('express');
const axios = require('axios');
const { isDeepStrictEqual } = require('node:util');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { logInternalError } = require('../utils/logging');
const audit = require('../utils/audit');

const router = express.Router();
const prisma = new PrismaClient();
function aiUrl() {
  return (process.env.AI_SERVICE_URL || 'http://localhost:8000').replace(/\/$/, '');
}

const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE']);

async function installed() {
  const url = aiUrl() + '/models';
  const options = {
    timeout: 8000,
    headers: {
      'x-ekip-service-key': process.env.AI_SERVICE_API_KEY || '',
      Connection: 'close',
    },
  };
  try {
    return (await axios.get(url, options)).data;
  } catch (error) {
    if (!TRANSIENT_CODES.has(error?.code)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return (await axios.get(url, options)).data;
  }
}

router.use(authenticate, requirePermission('workspace:manage'), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/', async (req, res) => {
  try {
    const registry = await installed();
    const { org_id, workspace_id } = req.user;
    const keys = registry.models.map((model) => model.config_key);
    const [runs, evaluations] = await Promise.all([
      prisma.aiAnswerHistory.groupBy({
        by: ['model_config_key'],
        where: {
          org_id, workspace_id, model_config_key: { in: keys }, model_latency_ms: { not: null },
          created_at: { gte: new Date(Date.now() - 30 * 86400000) },
        },
        _avg: { model_latency_ms: true },
        _count: { _all: true },
      }),
      prisma.modelEvaluation.findMany({
        where: { workspace_id, config_key: { in: keys }, workspace: { org_id } },
        orderBy: { updated_at: 'desc' },
        take: 100,
      }),
    ]);
    const latency = new Map(runs.map((entry) => [entry.model_config_key, {
      mean_ms: Math.round(entry._avg.model_latency_ms), sample_count: entry._count._all,
    }]));
    return res.json({
      ...registry, selected_model: req.user.chat_model || null,
      models: registry.models.map((model) => ({
        ...model, latency: latency.get(model.config_key) || null,
        evaluations: evaluations.filter((row) => row.config_key === model.config_key),
      })),
    });
  } catch (error) {
    logInternalError('[models] could not load dashboard', error);
    return res.status(503).json({ error: 'Model inventory or metrics are unavailable' });
  }
});

router.put('/selection', async (req, res) => {
  try {
    const selection = req.body?.model;
    if (selection !== null && typeof selection !== 'string') {
      return res.status(400).json({ error: 'Select an approved model or use the service default' });
    }
    if (selection !== null) {
      const registry = await installed();
      if (!registry.models.some(({ name, approved }) => approved && name === selection)) {
        return res.status(400).json({ error: 'The selected model must be approved and installed' });
      }
    }
    const { org_id, workspace_id, chat_model } = req.user;
    const changed = await prisma.workspace.updateMany({
      where: { id: workspace_id, org_id }, data: { chat_model: selection },
    });
    if (!changed.count) return res.status(404).json({ error: 'Workspace not found' });
    await audit.logChange(req, 'update', { type: 'model_selection', id: workspace_id },
      { model: chat_model || null }, { model: selection });
    return res.json({ selected_model: selection });
  } catch (error) {
    logInternalError('[models] could not update selection', error);
    return res.status(503).json({ error: 'Could not update the selected model' });
  }
});

router.post('/evaluations', async (req, res) => {
  const { config, variants } = req.body || {};
  const fixture = config?.fixture_sha256;
  const metrics = variants?.['hybrid-rerank']?.all;
  if (config?.mode !== 'live' || !/^[a-f0-9]{64}$/.test(fixture || '') || !metrics) {
    return res.status(400).json({ error: 'Choose a live EKIP hybrid-rerank metrics JSON report' });
  }
  const scores = {};
  for (const name of ['recall_at_k', 'answer_accuracy', 'citation_precision', 'faithfulness']) {
    const metric = metrics[name];
    if (metric?.mean != null && (!Number.isFinite(metric.mean) || metric.mean < 0 || metric.mean > 1)) {
      return res.status(400).json({ error: 'Evaluation metrics must be between zero and one' });
    }
    scores[name] = metric?.mean ?? null;
  }
  try {
    const registry = await installed();
    const model = registry.models.find((row) => row.config_key === config.runtime_key &&
      isDeepStrictEqual(row.config, config.runtime));
    if (!model) return res.status(409).json({ error: 'The report configuration does not match an installed model revision' });
    const identity = { workspace_id: req.user.workspace_id, config_key: model.config_key, fixture_sha: fixture };
    const entry = await prisma.modelEvaluation.upsert({
      where: { workspace_id_config_key_fixture_sha: identity },
      create: { ...identity, scores },
      update: { scores },
    });
    await audit.log(req, 'import', { type: 'model_evaluation', id: model.config_key }, { fixture_sha: fixture });
    return res.status(201).json(entry);
  } catch (error) {
    logInternalError('[models] could not import evaluation', error);
    return res.status(503).json({ error: 'Could not import this evaluation report' });
  }
});

module.exports = router;
