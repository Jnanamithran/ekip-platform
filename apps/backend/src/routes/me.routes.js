const { Router } = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticate, hasEffectivePermission } = require('../middleware/auth.middleware');
const { availableModels } = require('../services/modelRegistry');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { connectorScope } = require('../services/connectorScope');
const { canViewPersonalData, maskPersonalPayload } = require('../services/piiMasking');

const db = new PrismaClient();
const router = Router();
const adminPermissions = ['users:manage', 'roles:manage', 'departments:manage', 'workspace:manage',
  'data_sources:manage', 'documents:manage_access', 'documents:delete', 'documents:reindex',
  'analytics:view', 'knowledge_gaps:view', 'evaluations:manage', 'audit:view',
  'playground:run', 'permissions:simulate_users', 'permissions:simulate_roles', 'drive:connect', 'drive:import'];
const preferenceKeys = {
  theme: 'theme', defaultModelId: 'default_model_id', personalInstructions: 'personal_instructions',
  showReasoningSteps: 'show_reasoning_steps', autoScroll: 'auto_scroll',
  sidebarCollapsed: 'sidebar_collapsed', hasCompletedOnboarding: 'has_completed_onboarding',
  adminTourState: 'admin_tour_state',
};
const adminTourIds = new Set([
  'welcome', 'admin-panel', 'existing-connectors', 'add-connector', 'integrations', 'data-sources', 'documents',
  'permission-simulator', 'settings', 'models', 'search-settings', 'document-processing', 'users',
  'departments', 'roles', 'api-keys', 'analytics', 'query-history', 'knowledge-gaps',
  'knowledge-health', 'audit', 'document-access', 'evaluation-candidates', 'document-sets',
  'slack-bots', 'actions', 'token-rate-limits', 'agents',
]);
const idFor = ({ user_id, workspace_id }) => ({ user_id, workspace_id });
const preferencesFor = (row) => ({
  ...Object.fromEntries(Object.entries(preferenceKeys).map(([key, column]) => [key, row[column]])),
  defaultModelId: row.default_model_id || row.default_local_model,
});

router.use(authenticate, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/bootstrap', async (req, res, next) => {
  const user = req.user;
  const scope = idFor(user);
  try {
    const [preferences, workspace, models, connectors] = await Promise.all([
      db.userPreference.upsert({ where: { user_id_workspace_id: scope }, create: scope, update: {} }),
      db.workspace.findFirst({ where: { id: user.workspace_id, org_id: user.org_id },
        select: { id: true, name: true, org_id: true, organization: { select: { name: true } } } }),
      availableModels(db, user),
      db.connectorSource.findMany({ where: connectorScope(user), select: { id: true, name: true, kind: true },
        orderBy: { name: 'asc' }, take: 100 }),
    ]);
    if (!workspace) return res.sendStatus(404);
    const preferencesResponse = preferencesFor(preferences);
    const { drive_permission_id: _driveIdentity, ...profile } = user;
    return res.json({
      user: { ...profile, workspace_name: workspace.name, organization_name: workspace.organization.name },
      memberships: [{ id: workspace.id, name: workspace.name, organizationId: workspace.org_id }],
      permissions: user.permissions,
      preferences: preferencesResponse,
      availableModels: models,
      capabilities: {
        externalModelsEnabled: models.some(({ external }) => external),
        webSearchEnabled: false, webSearchReason: 'Ask uses workspace sources.',
        webSearchWithLocalModel: false, webSearchForExternalModels: false,
        canUploadDocs: hasEffectivePermission(user, 'documents:upload'),
        canAccessAdmin: adminPermissions.some((permission) => hasEffectivePermission(user, permission)),
        activeConnectors: connectors,
      },
    });
  } catch (error) { return next(error); }
});

router.patch('/preferences', async (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !Object.hasOwn(preferenceKeys, key))) {
    return res.status(400).json({ error: 'Provide valid preference fields.' });
  }
  const data = {};
  for (const [key, value] of Object.entries(body)) {
    const valid = key === 'theme' ? ['light', 'dark', 'system'].includes(value)
      : key === 'personalInstructions' ? typeof value === 'string' && value.length <= 1600
        : key === 'defaultModelId' ? value === null || (typeof value === 'string' && /^[\w:./-]{1,200}$/.test(value))
          : key === 'adminTourState' ? Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
            Object.keys(value).length <= adminTourIds.size &&
            Object.entries(value).every(([id, complete]) => adminTourIds.has(id) && complete === true))
          : typeof value === 'boolean';
    if (!valid) return res.status(400).json({ error: 'One or more preferences have an invalid value.' });
    data[preferenceKeys[key]] = value;
  }
  try {
    if (data.default_model_id && !(await availableModels(db, req.user)).some(({ id }) => id === data.default_model_id)) {
      return res.status(403).json({ error: 'This model is unavailable for your role.', code: 'MODEL_UNAVAILABLE' });
    }
    if (Object.hasOwn(data, 'default_model_id')) {
      data.default_local_model = data.default_model_id?.startsWith('local:') ? data.default_model_id : null;
      if (data.default_local_model) data.default_model_id = null;
    }
    const scope = idFor(req.user);
    if (Object.hasOwn(data, 'admin_tour_state')) {
      const current = await db.userPreference.findUnique({
        where: { user_id_workspace_id: scope },
        select: { admin_tour_state: true },
      });
      data.admin_tour_state = { ...current?.admin_tour_state, ...data.admin_tour_state };
    }
    const preferences = await db.userPreference.upsert({
      where: { user_id_workspace_id: scope }, create: { ...scope, ...data }, update: data,
    });
    return res.json({ preferences: preferencesFor(preferences) });
  } catch (error) { return next(error); }
});

router.get('/knowledge', async (req, res, next) => {
  if (!hasEffectivePermission(req.user, 'documents:search')) return res.sendStatus(403);
  const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 160) : '';
  try {
    const [documents, departments] = await Promise.all([
      db.document.findMany({
        where: { ...documentAccessWhere(req.user), status: 'Indexed',
          ...(query && { filename: { contains: query, mode: 'insensitive' } }) },
        select: { id: true, filename: true, department_id: true, version_number: true }, orderBy: { filename: 'asc' }, take: 100,
      }),
      db.department.findMany({
        where: { workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
          ...(!req.user.is_owner && { id: { in: req.user.department_ids } }) },
        select: { id: true, name: true }, orderBy: { name: 'asc' },
      }),
    ]);
    const knowledge = { documents, departments };
    return res.json(canViewPersonalData(req.user) ? knowledge : maskPersonalPayload(knowledge));
  } catch (error) { return next(error); }
});

module.exports = { router };
