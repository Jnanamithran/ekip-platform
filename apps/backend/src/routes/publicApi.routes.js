const express = require('express');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { authenticatePublicApi } = require('../middleware/publicApiAuth');
const { queryLimiter } = require('../middleware/rateLimiter');
const { ask } = require('../controllers/ai.controller');
const { createKey } = require('../services/publicApiKeys');
const audit = require('../utils/audit');

const router = express.Router();
const prisma = new PrismaClient();
const selected = { id: true, name: true, role_id: true, expires_at: true, revoked_at: true, created_at: true };
const ownerScope = (user) => ({ user_id: user.user_id, org_id: user.org_id, workspace_id: user.workspace_id });

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/ask', authenticatePublicApi, queryLimiter, (req, res) => {
  req.headers.accept = 'application/json';
  req.body = { query: req.body?.query, request_id: randomUUID() };
  return ask(req, res);
});

router.get('/api-keys', authenticate, async (req, res, next) => {
  try {
    const keys = await prisma.publicApiKey.findMany({
      where: ownerScope(req.user),
      select: selected,
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    res.json({ keys });
  } catch (error) {
    next(error);
  }
});

router.post('/api-keys', authenticate, requirePermission('documents:search'), queryLimiter, async (req, res, next) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const lifetime = req.body?.expires_in_days ?? 30;
  if (!name || name.length > 80 || !Number.isInteger(lifetime) || lifetime < 1 || lifetime > 90) {
    return res.status(400).json({ error: 'Provide a key name (1-80 characters) and an expiration of 1-90 days' });
  }
  const { token, digest } = createKey();
  try {
    const key = await prisma.publicApiKey.create({
      data: {
        ...ownerScope(req.user), role_id: req.user.role_id, is_owner: req.user.is_owner,
        digest, name, expires_at: new Date(Date.now() + lifetime * 86400000),
      },
      select: selected,
    });
    await audit.log(req, 'create', { type: 'public_api_key', id: key.id }, { expires_at: key.expires_at.toISOString() });
    res.status(201).json({ ...key, scope: 'documents:ask', token });
  } catch (error) {
    next(error);
  }
});

router.delete('/api-keys/:id', authenticate, async (req, res, next) => {
  try {
    const revoked = await prisma.publicApiKey.updateMany({
      where: { ...ownerScope(req.user), id: req.params.id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (revoked.count) {
      await audit.log(req, 'revoke', { type: 'public_api_key', id: req.params.id });
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

module.exports = router;
