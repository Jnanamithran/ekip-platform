const express = require('express');
const { timingSafeEqual } = require('node:crypto');
const { createOrganization } = require('../controllers/organization.controller');
const { signupLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

function requireSignupAccess(req, res, next) {
  if (process.env.EKIP_ALLOW_OPEN_SIGNUP === 'false') {
    return res.status(403).json({ error: 'Organization signup is disabled' });
  }
  const requiredToken = process.env.EKIP_SIGNUP_TOKEN;
  if (requiredToken) {
    const provided = String(req.get('x-ekip-signup-token') || req.body?.signup_token || '');
    const a = Buffer.from(requiredToken);
    const b = Buffer.from(provided);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return res.status(403).json({ error: 'Valid signup token is required' });
    }
  }
  return next();
}

router.post('/', signupLimiter, requireSignupAccess, createOrganization);

module.exports = router;
