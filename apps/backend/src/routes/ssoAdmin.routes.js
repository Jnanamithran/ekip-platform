const express = require('express');
const { randomBytes } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const router = express.Router();

const SLUG_RE = /^[a-z0-9-]{1,40}$/;

function requireOwner(req, res, next) {
  if (!req.user?.is_owner) {
    return res.status(403).json({ error: 'Only the organization Owner can manage SSO configuration.' });
  }
  return next();
}

function trimTrailingSlashes(value) {
  let result = String(value || '');
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

router.use(requireOwner);

router.get('/', async (req, res, next) => {
  try {
    const backendUrl = trimTrailingSlashes(process.env.SSO_BACKEND_URL || process.env.BACKEND_URL || `${req.protocol}://${req.get('host')}`);
    let parsed = {};
    try {
      parsed = JSON.parse(process.env.EKIP_SSO_CONNECTIONS || '{}');
    } catch {
      parsed = {};
    }

    const connections = Object.entries(parsed)
      .filter(([, cfg]) => cfg && cfg.orgId === req.user.org_id)
      .map(([code, cfg]) => ({
        code,
        protocol: cfg.protocol,
        workspaceId: cfg.workspaceId,
        departmentId: cfg.departmentId,
        defaultRoleId: cfg.defaultRoleId,
        callbackUrl: `${backendUrl}/sso/${code}/callback`,
        scimUrl: `${backendUrl}/scim/v2/${code}`,
        hasClientSecretEnv: Boolean(cfg.clientSecretEnv),
        hasScimTokenEnv: Boolean(cfg.scimTokenEnv),
      }));

    const [departments, roles] = await Promise.all([
      prisma.department.findMany({
        where: { workspace_id: req.user.workspace_id },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      prisma.organizationRole.findMany({
        where: { org_id: req.user.org_id, is_owner: false, scope_review_required: false },
        orderBy: { position: 'asc' },
        select: { id: true, name: true, scope: true },
      }),
    ]);

    return res.json({
      orgId: req.user.org_id,
      workspaceId: req.user.workspace_id,
      backendUrl,
      connections,
      departments,
      roles,
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/generate', async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
  const protocol = req.body?.protocol === 'saml' ? 'saml' : 'oidc';
  const departmentId = typeof req.body?.department_id === 'string' ? req.body.department_id : '';
  const defaultRoleId = typeof req.body?.default_role_id === 'string' ? req.body.default_role_id : '';

  if (!SLUG_RE.test(code)) {
    return res.status(400).json({ error: 'SSO code must be 1-40 lowercase letters, numbers, or hyphens.' });
  }
  if (!departmentId || !defaultRoleId) {
    return res.status(400).json({ error: 'Select a department and a default non-Owner role.' });
  }

  const prefix = code.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const scimTokenEnv = `${prefix}_SCIM_TOKEN`;
  const scimToken = randomBytes(32).toString('hex');
  const backendUrl = trimTrailingSlashes(process.env.SSO_BACKEND_URL || process.env.BACKEND_URL || `${req.protocol}://${req.get('host')}`);

  const entry = {
    protocol,
    orgId: req.user.org_id,
    workspaceId: req.user.workspace_id,
    departmentId,
    defaultRoleId,
    scimTokenEnv,
  };

  const envLines = [`${scimTokenEnv}=${scimToken}`];
  if (protocol === 'oidc') {
    const secretEnv = `${prefix}_OIDC_SECRET`;
    entry.issuer = String(req.body?.issuer || 'https://idp.example.org').trim();
    entry.clientId = String(req.body?.client_id || '<client-id>').trim();
    entry.clientSecretEnv = secretEnv;
    envLines.unshift(`${secretEnv}=<paste-your-idp-client-secret>`);
  } else {
    entry.entryPoint = String(req.body?.entry_point || 'https://idp.example.org/sso/saml').trim();
    entry.idpIssuer = String(req.body?.idp_issuer || 'https://idp.example.org').trim();
    entry.idpCertificate = String(req.body?.idp_certificate || '<paste-idp-x509-certificate>').trim();
    entry.spEntityId = `${backendUrl}/sso/${code}`;
  }

  const jsonConfig = JSON.stringify({ [code]: entry });
  envLines.push(`EKIP_SSO_CONNECTIONS=${jsonConfig}`);

  return res.json({
    code,
    protocol,
    callbackUrl: `${backendUrl}/sso/${code}/callback`,
    scimUrl: `${backendUrl}/scim/v2/${code}`,
    envSnippet: envLines.join('\n'),
  });
});

module.exports = router;
