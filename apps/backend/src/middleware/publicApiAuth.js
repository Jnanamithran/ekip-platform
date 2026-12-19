const { PrismaClient } = require('@prisma/client');
const { resolveApiKey } = require('../services/publicApiKeys');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();

function getApiToken(req) {
  return /^Bearer (ekip_key_[A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '')?.[1];
}

async function authenticatePublicApi(req, res, next) {
  const token = getApiToken(req);
  try {
    const key = token && await resolveApiKey(prisma, token);
    if (!key) return res.status(401).json({ error: 'Invalid, expired or revoked API key' });
    req.user = key.principal;
    req.publicApiKeyId = key.id;
    req.headers['x-ai-token'] = token;
    req.refreshPublicApiAuthorization = () => resolveApiKey(prisma, token);
    return next();
  } catch (error) {
    logInternalError('[public-api] authorization failed', error);
    return res.status(500).json({ error: 'Could not authorize API key' });
  }
}

module.exports = { authenticatePublicApi, getApiToken };
