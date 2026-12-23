const express = require('express');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { rateLimit } = require('express-rate-limit');
const audit = require('../utils/audit');
const { logInternalError } = require('../utils/logging');
const { getConnection, scimBearerMatches, scopedRole, userBinding, opaqueCode, invalidateSessions } =
  require('../services/federation');

const router = express.Router();
const prisma = new PrismaClient();
const userSchema = 'urn:ietf:params:scim:schemas:core:2.0:User';
const errorSchema = 'urn:ietf:params:scim:api:messages:2.0:Error';

function failure(res, status, detail) {
  return res.status(status).json({ schemas: [errorSchema], status: String(status), detail });
}

function scopedIdentity(connection) {
  return { connection: connection.slug, user: userBinding(connection) };
}

function location(connection, id) {
  const path = '/scim/v2/' + connection.slug + '/Users/' + encodeURIComponent(id);
  return new URL(path, process.env.SSO_BACKEND_URL || 'http://localhost:5000').href;
}

function representation(connection, identity) {
  return {
    schemas: [userSchema], id: identity.user_id, externalId: identity.subject,
    userName: identity.user.email, active: identity.user.active,
    meta: { resourceType: 'User', location: location(connection, identity.user_id) },
  };
}

function userName(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    ? value.toLowerCase() : null;
}

function validatedUpdate(values) {
  const fields = {};
  if (Object.hasOwn(values, 'userName')) {
    fields.email = userName(values.userName);
    if (!fields.email) return null;
  }
  if (Object.hasOwn(values, 'active')) {
    const active = values.active;
    if (typeof active === 'boolean') fields.active = active;
    else if (typeof active === 'string' && /^(true|false)$/i.test(active)) fields.active = active.toLowerCase() === 'true';
    else return null;
  }
  return Object.keys(fields).length ? fields : null;
}

function auditScim(db, req, action, id) {
  const connection = req.scim;
  return audit.write(db, { user: { org_id: connection.orgId, workspace_id: connection.workspaceId },
    ip: req.ip, headers: req.headers }, 'scim.' + action, { type: 'user', id }, { connection: connection.slug });
}

function handleError(res, error) {
  if (error?.code === 'P2002') return failure(res, 409, 'An account or federated identity already exists');
  if (error?.code === 'P2025') return failure(res, 404, 'User not found');
  logInternalError('[scim] provisioning request failed', error);
  return failure(res, 500, 'Provisioning could not be completed');
}

router.use(rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: true, legacyHeaders: false }));
router.use('/:slug', (req, res, next) => {
  res.set('Cache-Control', 'no-store').type('application/scim+json');
  try {
    const connection = getConnection(req.params.slug);
    if (!connection || !scimBearerMatches(connection, req.get('authorization'))) {
      return failure(res, 401, 'SCIM authentication required');
    }
    req.scim = connection;
    return next();
  } catch (error) {
    return handleError(res, error);
  }
});
router.use(express.json({ type: 'application/scim+json', limit: '64kb' }));

router.get('/:slug/ServiceProviderConfig', (req, res) => res.json({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 100 },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'Configured SCIM bearer credential' }],
}));

router.get('/:slug/Users', async (req, res) => {
  const { filter } = req.query;
  const match = typeof filter === 'string' && /^userName eq "([^"]+)"$/i.exec(filter);
  if (filter !== undefined && (!match || !userName(match[1]))) return failure(res, 400, 'Use a userName equality filter');
  const startIndex = Number(req.query.startIndex ?? 1);
  const count = Number(req.query.count ?? 100);
  if (!Number.isSafeInteger(startIndex) || startIndex < 1 || !Number.isSafeInteger(count) || count < 0 || count > 100) {
    return failure(res, 400, 'Use a valid startIndex and a count up to 100');
  }
  try {
    const where = scopedIdentity(req.scim);
    if (match) where.user.email = userName(match[1]);
    const [totalResults, rows] = await Promise.all([
      prisma.federatedIdentity.count({ where }),
      count ? prisma.federatedIdentity.findMany({
        where, orderBy: { user_id: 'asc' }, skip: startIndex - 1, take: count, include: { user: true },
      }) : [],
    ]);
    return res.json({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults, startIndex, itemsPerPage: rows.length, Resources: rows.map((row) => representation(req.scim, row)) });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get('/:slug/Users/:id', async (req, res) => {
  try {
    const identity = await prisma.federatedIdentity.findFirst({
      where: { ...scopedIdentity(req.scim), user_id: req.params.id }, include: { user: true },
    });
    return identity ? res.json(representation(req.scim, identity)) : failure(res, 404, 'User not found');
  } catch (error) {
    return handleError(res, error);
  }
});

router.post('/:slug/Users', async (req, res) => {
  const connection = req.scim;
  const externalId = req.body?.externalId;
  const email = userName(req.body?.userName);
  const fields = validatedUpdate({ userName: req.body?.userName, active: req.body?.active ?? true });
  if (!email || !fields || typeof externalId !== 'string' || !externalId.trim() || externalId.length > 250) {
    return failure(res, 400, 'An email userName, stable externalId and valid active status are required');
  }
  try {
    const password_hash = await bcrypt.hash(opaqueCode(), 10);
    const identity = await prisma.$transaction(async (db) => {
      const [department, role] = await Promise.all([
        db.department.findFirst({
          where: { id: connection.departmentId, workspace: { id: connection.workspaceId, org_id: connection.orgId } },
          select: { id: true },
        }),
        scopedRole(db, connection, connection.defaultRoleId),
      ]);
      if (!department || !role) return null;
      const row = await db.federatedIdentity.create({
        data: { connection: connection.slug, subject: externalId, user: { create: {
          email, active: fields.active, password_hash, role_id: role.id, department_id: department.id,
        } } },
        include: { user: true },
      });
      await auditScim(db, req, 'provision', row.user_id);
      return row;
    });
    if (!identity) return failure(res, 409, 'Provisioning scope is unavailable');
    return res.status(201).location(location(connection, identity.user_id)).json(representation(connection, identity));
  } catch (error) {
    return handleError(res, error);
  }
});

function patchFields(operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 10) return null;
  const values = {};
  for (const operation of operations) {
    if (typeof operation?.op !== 'string' || operation.op.toLowerCase() !== 'replace') return null;
    if (operation.path === 'active' || operation.path === 'userName') {
      values[operation.path] = operation.value;
    } else if (operation.path == null && operation.value && !Array.isArray(operation.value) &&
               typeof operation.value === 'object' && Object.keys(operation.value).every((key) =>
      ['active', 'userName'].includes(key)
    )) {
      Object.assign(values, operation.value);
    } else {
      return null;
    }
  }
  return validatedUpdate(values);
}

async function update(req, res) {
  const action = req.method === 'DELETE' ? 'deprovision' : 'update';
  const fields = action === 'deprovision' ? { active: false }
    : req.method === 'PATCH' ? patchFields(req.body?.Operations)
      : validatedUpdate({ userName: req.body?.userName,
        ...(Object.hasOwn(req.body || {}, 'active') && { active: req.body.active }) });
  if (!fields) return failure(res, 400, 'Only active and userName replacements are supported');
  try {
    const connection = req.scim;
    const identity = await prisma.$transaction(async (db) => {
      const existing = await db.federatedIdentity.findFirst({
        where: { ...scopedIdentity(connection), user_id: req.params.id }, include: { user: true },
      });
      if (!existing || (req.body?.externalId !== undefined && req.body.externalId !== existing.subject)) return null;
      const changed = Object.entries(fields).some(([key, value]) => existing.user[key] !== value);
      if (!changed) return existing;
      const user = await invalidateSessions(db, existing.user_id, fields);
      await auditScim(db, req, action, user.id);
      return { ...existing, user };
    });
    if (!identity) return failure(res, 404, 'User or immutable external identity not found');
    return action === 'deprovision' ? res.status(204).end() : res.json(representation(connection, identity));
  } catch (error) {
    return handleError(res, error);
  }
}

router.patch('/:slug/Users/:id', update);
router.put('/:slug/Users/:id', update);
router.delete('/:slug/Users/:id', update);

module.exports = router;
