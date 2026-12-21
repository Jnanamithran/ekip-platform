const express = require('express');
const router = express.Router();
const multer = require('multer');
const aiController = require('../controllers/ai.controller');
const playground = require('../controllers/playground.controller');
const permissionSimulator = require('../controllers/permissionSimulator.controller');
const documentVersions = require('../controllers/documentVersions.controller');
const documentImpact = require('../controllers/documentImpact.controller');
const accessRequests = require('../controllers/accessRequests.controller');
const conversations = require('../controllers/conversations.controller');
const answerAccess = require('../controllers/answerAccess.controller');
const teamAssistants = require('../controllers/teamAssistants.controller');
const evaluationFeedback = require('../controllers/evaluationFeedback.controller');
const prompts = require('../controllers/prompts.controller');
const subscriptions = require('../controllers/subscriptions.controller');
const { listQueryableDataSources } = require('../controllers/dataSource.controller');
const { PLAYGROUND_RUN, SIMULATE_ROLES, SIMULATE_USERS } = require('../utils/permissions');
const {
  authenticate,
  requirePermission,
  requireAnyPermission,
} = require('../middleware/auth.middleware');
const { queryLimiter, uploadLimiter, bulkExtractionLimiter } = require('../middleware/rateLimiter');
const { authenticatePublicApi, getApiToken } = require('../middleware/publicApiAuth');
const { protectDocumentResponses } = require('../services/piiMasking');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

router.post('/ingestion-jobs/:id/progress', aiController.updateIngestionProgress);

function authenticateAiRequest(req, res, next) {
  const apiCallback = (req.method === 'GET' && req.path === '/index-scope') ||
    (req.method === 'POST' && req.path === '/authorize-context');
  if (apiCallback && getApiToken(req) && aiController.hasIngestionServiceKey(req)) {
    return authenticatePublicApi(req, res, next);
  }
  return authenticate(req, res, next);
}

router.use(authenticateAiRequest, protectDocumentResponses, (req, res, next) => {
  const [, token] = req.headers.authorization.split(' ');
  req.headers['x-ai-token'] = token;
  next();
});

// Query the knowledge base (retrieval + generation + citations)
router.post('/ask', requirePermission('documents:search'), queryLimiter, bulkExtractionLimiter, aiController.ask);
router.post('/access-requests', requirePermission('documents:search'), queryLimiter, accessRequests.requestAccess);
router.get('/access-requests/inbox', requirePermission('documents:search'), queryLimiter, accessRequests.listInbox);
router.patch('/access-requests/:id', requirePermission('documents:search'), queryLimiter, accessRequests.decide);
router.post('/route/classify', requireAnyPermission('documents:search', 'data:query'), queryLimiter, aiController.classifyAskRoute);
router.get('/prompts', requireAnyPermission('documents:search', 'data:query'), prompts.list);
router.post('/prompts', requireAnyPermission('documents:search', 'data:query'), prompts.create);
router.patch('/prompts/:id', requireAnyPermission('documents:search', 'data:query'), prompts.update);
router.delete('/prompts/:id', requireAnyPermission('documents:search', 'data:query'), prompts.remove);
router.post('/extract-table', requirePermission('documents:search'), queryLimiter, bulkExtractionLimiter, aiController.extractTable);
router.get('/subscriptions', requirePermission('documents:search'), subscriptions.list);
router.post('/subscriptions', requirePermission('documents:search'), subscriptions.follow);
router.post('/subscriptions/read', requirePermission('documents:search'), subscriptions.markRead);
router.delete('/subscriptions/:id', requirePermission('documents:search'), subscriptions.unfollow);
router.post('/compare', requirePermission('documents:search'), queryLimiter, bulkExtractionLimiter, aiController.compareFiles);
router.post('/documents/:id/spreadsheet-query', requirePermission('documents:search'), queryLimiter, aiController.querySpreadsheet);
router.get('/index-scope', requirePermission('documents:search'), aiController.documentIndexScope);
router.get('/documents/:id/related', requirePermission('documents:search'), queryLimiter, aiController.relatedDocuments);
router.get('/documents/:id/versions', requirePermission('documents:search'), documentVersions.list);
router.get('/documents/:id/citation-access', requirePermission('documents:search'), answerAccess.citation);
router.get('/documents/:id/impact', requirePermission('documents:search'), documentImpact.read);
router.patch(
  '/documents/:id/supersedes', requirePermission('documents:search'),
  requirePermission('documents:reindex'), documentVersions.setSupersedes
);
const playgroundPermissions = [requirePermission('documents:search'), requirePermission(PLAYGROUND_RUN)];
router.get('/playground/options', ...playgroundPermissions, playground.options);
router.get('/playground/traces', ...playgroundPermissions, playground.listTraces);
router.get('/playground/traces/:id', ...playgroundPermissions, playground.getTrace);
router.post('/playground', ...playgroundPermissions, queryLimiter, playground.run);
router.post('/playground/authorize-context', ...playgroundPermissions, playground.authorizeContext);
const simulatorPermissions = [requirePermission('documents:search'), requireAnyPermission(SIMULATE_ROLES, SIMULATE_USERS)];
router.get('/permission-simulator/options', ...simulatorPermissions, permissionSimulator.options);
router.post('/permission-simulator', ...simulatorPermissions, queryLimiter, permissionSimulator.run);
router.post(
  '/authorize-context',
  requirePermission('documents:search'),
  aiController.authorizeDocumentContext
);
router.get('/sql/sources', requirePermission('data:query'), listQueryableDataSources);
router.post('/sql/ask', requirePermission('data:query'), queryLimiter, aiController.askSql);
router.post('/ask/progress', requirePermission('documents:search'), aiController.updateAskProgress);
router.get('/ask/progress/:requestId', requirePermission('documents:search'), aiController.getAskProgress);
router.get('/history', requireAnyPermission('documents:search', 'data:query'), aiController.listAnswerHistory);
router.get('/history/:historyId/copy', requirePermission('documents:search'), answerAccess.copy);
router.get('/conversations', requireAnyPermission('documents:search', 'data:query'), conversations.list);
router.post('/conversations', requireAnyPermission('documents:search', 'data:query'), conversations.create);
router.post('/conversations/:id/branches', requireAnyPermission('documents:search', 'data:query'), conversations.branch);
router.patch('/conversations/:id', requireAnyPermission('documents:search', 'data:query'), conversations.rename);
router.delete('/conversations/:id', requireAnyPermission('documents:search', 'data:query'), conversations.remove);
router.post('/conversations/:id/shares', requirePermission('documents:search'), conversations.share);
router.delete('/conversations/:id/shares/:viewerId', requirePermission('documents:search'), conversations.unshare);
router.get('/shared-conversations', requirePermission('documents:search'), conversations.sharedList);
router.get('/shared-conversations/:id', requirePermission('documents:search'), conversations.sharedRead);
router.post('/history/:historyId/rating', requirePermission('documents:search'), evaluationFeedback.rate);
router.post('/history/:historyId/feedback', requirePermission('documents:search'), evaluationFeedback.submit);
router.delete('/history', requireAnyPermission('documents:search', 'data:query'), aiController.clearAnswerHistory);

const reviewPermissions = requireAnyPermission('documents:upload', 'documents:manage_access');
router.get('/document-drafts', reviewPermissions, aiController.listDrafts);
router.get('/document-drafts/:id/source', reviewPermissions, aiController.downloadDraft);
router.post('/document-drafts/:id/:action', reviewPermissions, uploadLimiter, aiController.transitionDraft);
router.delete('/document-drafts/:id', requirePermission('documents:upload'), aiController.deleteDraft);

const useAssistants = requirePermission('documents:search');
const manageAssistants = requirePermission('workspace:manage');
router.get('/assistants', useAssistants, teamAssistants.list);
router.post('/assistants', useAssistants, manageAssistants, teamAssistants.save);
router.put('/assistants/:id', useAssistants, manageAssistants, teamAssistants.save);
router.delete('/assistants/:id', useAssistants, manageAssistants, teamAssistants.remove);

// Upload and process a document (ingestion pipeline)
router.post(
  '/ingest',
  requirePermission('documents:upload'),
  uploadLimiter,
  upload.single('file'),
  aiController.ingest
);
router.post(
  '/documents/:id/reindex',
  uploadLimiter,
  requirePermission('documents:reindex'),
  aiController.reindexDocument
);
router.post(
  '/documents/:id/progress',
  requireAnyPermission('documents:upload', 'drive:import', 'documents:reindex'),
  aiController.updateDocumentProgress
);
router.get('/documents/queue-status', requirePermission('documents:upload'), aiController.getUploadQueueStatus);
router.get(
  '/documents/:id/preview',
  requirePermission('documents:search'),
  aiController.previewDocument
);
router.patch(
  '/documents/:id/access',
  requirePermission('documents:manage_access'),
  aiController.updateDocumentAccess
);
router.get(
  '/folders',
  requireAnyPermission('documents:manage_access', 'documents:delete'),
  aiController.listDocumentFolders
);
router.delete('/folders/:id', requirePermission('documents:delete'), aiController.deleteDocumentFolder);
router.patch(
  '/folders/:id/access',
  requirePermission('documents:manage_access'),
  aiController.updateDocumentFolderAccess
);

// Rendered page image for citations, including text-PDF highlights (page is 1-based)
router.get(
  '/documents/:id/page-image/:page_num',
  requirePermission('documents:search'),
  aiController.getDocumentPageImage
);

// List documents available to the authenticated user
router.get(
  '/documents',
  requireAnyPermission(
    'documents:search',
    'documents:upload',
    'documents:delete',
    'documents:reindex',
    'documents:manage_access'
  ),
  aiController.listDocuments
);

// Delete an authorized document and all of its indexed chunks
router.delete(
  '/documents/:id',
  requirePermission('documents:delete'),
  aiController.deleteDocument
);

// Health check
router.get('/health', aiController.health);

module.exports = router;
