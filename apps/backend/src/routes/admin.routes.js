const express = require('express');
const { testDataSourceConnection } = require('../controllers/dataSourceConnection.controller');
const {
  authenticate,
  requirePermission,
  requireAnyPermission,
} = require('../middleware/auth.middleware');
const {
  createUser,
  listUsers,
  updateUser,
  resetPassword,
  deactivateUser,
  reactivateUser,
  createWorkspace,
  listWorkspaces,
  getWorkspaceDashboard,
  updateWorkspace,
  createDepartment,
  listDepartments,
  getDepartment,
  updateDepartment,
  deleteDepartment,
  listKnowledgeGaps,
  queryAnalytics,
  retrievalAnalytics,
  usageAnalytics,
  listAuditLogs,
  exportAuditLogs,
} = require('../controllers/admin.controller');
const { createDataSource, listDataSources, deleteDataSource } = require('../controllers/dataSource.controller');
const { getDataSourceSchema, refreshDataSourceSchema } = require('../controllers/dataSourceSchema.controller');
const evaluationFeedback = require('../controllers/evaluationFeedback.controller');
const documentAccessAudit = require('../controllers/documentAccessAudit.controller');
const {
  getDataSourcePolicy,
  updateDataSourcePolicy,
  activateDataSource,
  deactivateDataSource,
} = require('../controllers/dataSourcePolicy.controller');

const adminModules = require('../controllers/adminModules.controller');
const router = express.Router();

router.use(authenticate);
router.get('/query-history', requireAnyPermission('analytics:view', 'audit:view', 'workspace:manage'), adminModules.listQueryHistory);
router.get('/query-history/export', requireAnyPermission('analytics:view', 'audit:view', 'workspace:manage'), adminModules.exportQueryHistory);
router.get('/api-keys', requirePermission('workspace:manage'), adminModules.listWorkspaceApiKeys);
router.delete('/api-keys/:id', requirePermission('workspace:manage'), adminModules.revokeWorkspaceApiKey);
router.get('/document-sets', requireAnyPermission('documents:manage_access', 'workspace:manage'), adminModules.listDocumentSets);
router.post('/document-sets', requireAnyPermission('documents:manage_access', 'workspace:manage'), adminModules.saveDocumentSet);
router.put('/document-sets/:id', requireAnyPermission('documents:manage_access', 'workspace:manage'), adminModules.saveDocumentSet);
router.delete('/document-sets/:id', requireAnyPermission('documents:manage_access', 'workspace:manage'), adminModules.deleteDocumentSet);
router.get('/slack-bots', requirePermission('workspace:manage'), adminModules.listSlackBots);
router.post('/slack-bots', requirePermission('workspace:manage'), adminModules.saveSlackBot);
router.put('/slack-bots/:id', requirePermission('workspace:manage'), adminModules.saveSlackBot);
router.delete('/slack-bots/:id', requirePermission('workspace:manage'), adminModules.deleteSlackBot);
router.get('/actions', requirePermission('workspace:manage'), adminModules.listActions);
router.post('/actions', requirePermission('workspace:manage'), adminModules.saveAction);
router.put('/actions/:id', requirePermission('workspace:manage'), adminModules.saveAction);
router.delete('/actions/:id', requirePermission('workspace:manage'), adminModules.deleteAction);
router.get('/search-settings', requirePermission('workspace:manage'), adminModules.getSearchSettings);
router.put('/search-settings', requirePermission('workspace:manage'), adminModules.updateSearchSettings);
router.get('/document-processing', requirePermission('workspace:manage'), adminModules.getDocumentProcessing);
router.put('/document-processing', requirePermission('workspace:manage'), adminModules.updateDocumentProcessing);
router.get('/token-rate-limits', requirePermission('workspace:manage'), adminModules.listTokenRateLimits);
router.post('/token-rate-limits', requirePermission('workspace:manage'), adminModules.saveTokenRateLimit);
router.put('/token-rate-limits/:id', requirePermission('workspace:manage'), adminModules.saveTokenRateLimit);
router.delete('/token-rate-limits/:id', requirePermission('workspace:manage'), adminModules.deleteTokenRateLimit);
router.post('/data-sources', requireAnyPermission('data_sources:manage', 'workspace:manage'), createDataSource);
router.get('/data-sources', requireAnyPermission('data_sources:manage', 'workspace:manage'), listDataSources);
router.delete('/data-sources/:id', requireAnyPermission('data_sources:manage', 'workspace:manage'), deleteDataSource);
router.get('/audit', requirePermission('audit:view'), listAuditLogs);
router.get('/audit/alerts', requirePermission('audit:view'), require('../controllers/anomalyAlerts.controller').list);
router.get('/audit/document-access', requirePermission('audit:view'), documentAccessAudit.list);
router.get('/audit/export', requirePermission('audit:view'), exportAuditLogs);
router.get('/evaluation-candidates', requireAnyPermission('evaluations:manage', 'workspace:manage'), evaluationFeedback.list);
router.get('/evaluation-candidates/export', requireAnyPermission('evaluations:manage', 'workspace:manage'), evaluationFeedback.exportApproved);
router.patch('/evaluation-candidates/:id', requireAnyPermission('evaluations:manage', 'workspace:manage'), evaluationFeedback.review);
router.get('/analytics/queries', requirePermission('analytics:view'), queryAnalytics);
router.get('/knowledge-gaps', requireAnyPermission('knowledge_gaps:view', 'workspace:manage'), listKnowledgeGaps);
router.get('/analytics/usage', requirePermission('analytics:view'), usageAnalytics);
router.get('/analytics/retrieval', requirePermission('analytics:view'), retrievalAnalytics);
router.post('/users', createUser);
router.get('/users', requirePermission('users:manage'), listUsers);
router.patch('/users/:id', updateUser);
router.post('/users/:id/reset-password', resetPassword);
router.patch('/users/:id/deactivate', deactivateUser);
router.patch('/users/:id/reactivate', reactivateUser);

router.post('/workspaces', requirePermission('workspace:manage'), createWorkspace);
router.get('/workspaces', requirePermission('workspace:manage'), listWorkspaces);
router.get('/workspaces/:workspaceId', requirePermission('workspace:manage'), getWorkspaceDashboard);
router.patch('/workspaces/:workspaceId', requirePermission('workspace:manage'), updateWorkspace);

router.post(
  '/departments',
  requireAnyPermission('departments:manage', 'workspace:manage'),
  createDepartment
);
router.get(
  '/departments/:id',
  requireAnyPermission('departments:manage', 'workspace:manage', 'users:manage'),
  getDepartment
);
router.patch(
  '/departments/:id',
  requireAnyPermission('departments:manage', 'workspace:manage'),
  updateDepartment
);
router.delete(
  '/departments/:id',
  requireAnyPermission('departments:manage', 'workspace:manage'),
  deleteDepartment
);
router.get(
  '/departments',
  requireAnyPermission('departments:manage', 'workspace:manage', 'users:manage', 'roles:manage'),
  listDepartments
);
router.post(
  '/data-sources/:id/test-connection',
  requireAnyPermission('data_sources:manage', 'workspace:manage'),
  testDataSourceConnection
);

router.get('/data-sources/:id/schema', requireAnyPermission('data_sources:manage', 'workspace:manage'), getDataSourceSchema);
router.post('/data-sources/:id/schema/refresh', requireAnyPermission('data_sources:manage', 'workspace:manage'), refreshDataSourceSchema);
router.get('/data-sources/:id/policy', requireAnyPermission('data_sources:manage', 'workspace:manage'), getDataSourcePolicy);
router.put('/data-sources/:id/policy', requireAnyPermission('data_sources:manage', 'workspace:manage'), updateDataSourcePolicy);
router.post('/data-sources/:id/activate', requireAnyPermission('data_sources:manage', 'workspace:manage'), activateDataSource);
router.post('/data-sources/:id/deactivate', requireAnyPermission('data_sources:manage', 'workspace:manage'), deactivateDataSource);

module.exports = router;
