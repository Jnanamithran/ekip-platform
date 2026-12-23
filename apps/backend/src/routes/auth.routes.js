const express = require('express');
const { login, getMe, refresh, logout, changePassword, setupMfa, enableMfa, disableMfa } = require('../controllers/auth.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { loginIpLimiter, loginAccountLimiter, refreshLimiter, mfaSetupLimiter } = require('../middleware/rateLimiter');


const router = express.Router();

router.post('/login',loginIpLimiter, loginAccountLimiter, login);
router.post('/refresh', refreshLimiter, refresh);
router.post('/logout', logout);

router.get('/me', authenticate, getMe);
router.post('/change-password', authenticate, changePassword);
router.post('/mfa/setup', authenticate, mfaSetupLimiter, setupMfa);
router.post('/mfa/enable', authenticate, enableMfa);
router.post('/mfa/disable', authenticate, disableMfa);

module.exports = router;
