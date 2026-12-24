const express = require('express');
const {
  authenticate,
  requirePermission,
  requireAnyPermission,
} = require('../middleware/auth.middleware');
const { importLimiter } = require('../middleware/rateLimiter');
const { offline } = require('../services/connectorAdapters');
const {
  connect, callback, completeDriveConnection, status, listFolders, listFiles, importFiles, disconnect, verifyDriveIdentity,
} = require('../controllers/integrations.controller');

const router = express.Router();
router.use('/google', (_req, res, next) => {
  if (['1', 'true', 'yes'].includes(String(process.env.EKIP_OFFLINE).toLowerCase())) {
    return res.status(503).json({ error: 'Google Drive is disabled in offline mode' });
  }
  return next();
});
router.use((_req, res, next) => {
  if (process.env.EKIP_OFFLINE === '1' || offline()) {
    return res.status(503).json({ error: 'Online integrations are disabled in this deployment' });
  }
  return next();
});

// Relay the provider response to the browser. Only an authenticated completion can save credentials.
router.get('/google/callback', callback);

router.use(authenticate);

router.get('/google/connect', requirePermission('drive:connect'), connect);
router.post('/google/complete', requirePermission('drive:connect'), completeDriveConnection);
router.get('/google/status', requireAnyPermission('drive:connect', 'drive:import'), status);
router.post('/google/verify-identity', requireAnyPermission('drive:connect', 'drive:import'), verifyDriveIdentity);
router.get('/google/folders', requirePermission('drive:import'), listFolders);
router.get('/google/files', requirePermission('drive:import'), listFiles);
router.post('/google/import', requirePermission('drive:import'), importLimiter, importFiles);
router.delete(
  '/google/disconnect',
  requireAnyPermission('drive:connect', 'drive:import'),
  disconnect
);

module.exports = router;