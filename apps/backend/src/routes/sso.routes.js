const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { SAML } = require('@node-saml/node-saml');
const { rateLimit } = require('express-rate-limit');
const { hashToken } = require('../utils/refreshToken');
const { issueSession } = require('../controllers/auth.controller');
const { logInternalError } = require('../utils/logging');
const audit = require('../utils/audit');
const {
  getConnection, secret, roleForGroups, scopedRole, userBinding, opaqueCode, invalidateSessions,
} = require('../services/federation');

const router = express.Router();
const prisma = new PrismaClient();
const flowLifetime = 5 * 60 * 1000;
const codePattern = /^[A-Za-z0-9_-]{43}$/;
const proofPattern = /^[a-f0-9]{64}$/;
const discovery = new Map();

function callbackUrl(connection) {
  const origin = process.env.SSO_BACKEND_URL || 'http://localhost:5000';
  return new URL('/sso/' + connection.slug + '/callback', origin);
}

function frontendLogin() {
  return new URL('/login', process.env.FRONTEND_URL || 'http://localhost:5173');
}

async function put(db, slug, purpose, key, payload, lifetime = flowLifetime) {
  return db.ssoExchange.create({ data: {
    digest: hashToken(key), connection: slug, purpose, payload,
    expires_at: new Date(Date.now() + lifetime),
  } });
}

async function consume(db, slug, purpose, key) {
  const digest = hashToken(key);
  const where = { digest, connection: slug, purpose, expires_at: { gt: new Date() } };
  const row = await db.ssoExchange.findFirst({ where });
  if (!row) return null;
  const removed = await db.ssoExchange.deleteMany({ where });
  return removed.count ? row.payload : null;
}

async function oidc(connection) {
  const lib = await import('openid-client');
  if (!discovery.has(connection.slug)) {
    const clientSecret = secret(connection.clientSecretEnv);
    if (!clientSecret || typeof connection.clientId !== 'string') throw new Error('OIDC client configuration is incomplete');
    const promise = lib.discovery(new URL(connection.issuer), connection.clientId, clientSecret, lib.ClientSecretBasic(clientSecret));
    discovery.set(connection.slug, promise);
    promise.catch(() => discovery.delete(connection.slug));
  }
  return { lib, client: await discovery.get(connection.slug) };
}

function saml(connection, state) {
  const key = (id) => state + '/' + id;
  const cache = {
    async saveAsync(id, value) {
      await put(prisma, connection.slug, 'saml-request', key(id), { value });
      return { value, createdAt: Date.now() };
    },
    async getAsync(id) {
      const row = await prisma.ssoExchange.findFirst({
        where: { digest: hashToken(key(id)), connection: connection.slug,
          purpose: 'saml-request', expires_at: { gt: new Date() } },
      });
      return row?.payload.value ?? null;
    },
    async removeAsync(id) {
      const row = id && await consume(prisma, connection.slug, 'saml-request', key(id));
      return row?.value ?? null;
    },
    async consumeAsync(id) {
      const row = await consume(prisma, connection.slug, 'saml-request', key(id));
      return row?.value ?? null;
    },
  };
  const privateKey = secret(connection.spPrivateKeyEnv);
  return new SAML({
    callbackUrl: callbackUrl(connection).href,
    entryPoint: new URL(connection.entryPoint).href,
    issuer: connection.spEntityId,
    audience: connection.spEntityId,
    idpIssuer: connection.idpIssuer,
    idpCert: connection.idpCertificate,
    validateInResponseTo: 'always',
    requestIdExpirationPeriodMs: flowLifetime,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    acceptedClockSkewMs: 5000,
    maxAssertionAgeMs: flowLifetime,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    ...(privateKey && { privateKey }),
    cacheProvider: cache,
  });
}

const ssoLimit = rateLimit({
  windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many federation requests. Try again in a minute.' },
});
router.use(ssoLimit, (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});

router.get('/:slug/start', async (req, res) => {
  try {
    const connection = getConnection(req.params.slug);
    const proof = req.query.challenge;
    if (!connection || typeof proof !== 'string' || !proofPattern.test(proof)) {
      return res.status(404).json({ error: 'SSO connection unavailable' });
    }
    await prisma.ssoExchange.deleteMany({ where: { expires_at: { lte: new Date() } } });
    const state = opaqueCode();
    const flow = { proof };
    let target;
    if (connection.protocol === 'oidc') {
      const { lib, client } = await oidc(connection);
      flow.verifier = lib.randomPKCECodeVerifier();
      flow.nonce = lib.randomNonce();
      target = lib.buildAuthorizationUrl(client, {
        redirect_uri: callbackUrl(connection).href,
        scope: 'openid profile email',
        code_challenge: await lib.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: 'S256',
        nonce: flow.nonce,
        state,
      }).href;
    } else {
      target = await saml(connection, state).getAuthorizeUrlAsync(state, undefined, {});
    }
    await put(prisma, connection.slug, 'flow', state, flow);
    return res.redirect(target);
  } catch (error) {
    logInternalError('[sso] could not start sign-in', error);
    return res.status(503).json({ error: 'Could not start single sign-on' });
  }
});

async function callback(req, res) {
  const target = frontendLogin();
  try {
    const connection = getConnection(req.params.slug);
    const isSaml = connection?.protocol === 'saml';
    const state = isSaml ? req.body?.RelayState : req.query.state;
    if (!connection || typeof state !== 'string' || !codePattern.test(state) ||
        (isSaml ? req.method !== 'POST' : req.method !== 'GET')) {
      throw new Error('Sign-in flow is unavailable');
    }
    const flow = await consume(prisma, connection.slug, 'flow', state);
    if (!flow) throw new Error('Sign-in flow expired or was already used');
    let subject;
    let groups;
    const groupClaim = connection.groupsClaim || 'groups';
    if (isSaml) {
      const { profile, loggedOut } = await saml(connection, state).validatePostResponseAsync(req.body);
      if (loggedOut || !profile || profile.issuer !== connection.idpIssuer) throw new Error('Invalid SAML issuer');
      subject = profile.nameID;
      groups = profile.attributes?.[groupClaim] || profile[groupClaim];
    } else {
      const { lib, client } = await oidc(connection);
      const incoming = callbackUrl(connection);
      incoming.search = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      const tokens = await lib.authorizationCodeGrant(client, incoming, {
        pkceCodeVerifier: flow.verifier, expectedState: state, expectedNonce: flow.nonce, idTokenExpected: true,
      });
      const claims = tokens.claims();
      subject = claims?.sub;
      groups = claims?.[groupClaim];
    }
    if (typeof subject !== 'string' || !subject || subject.length > 250) throw new Error('Missing identity subject');

    const ticket = opaqueCode();
    await prisma.$transaction(async (db) => {
      const identity = await db.federatedIdentity.findFirst({
        where: { connection: connection.slug, subject, user: { ...userBinding(connection), active: true } },
        include: { user: true },
      });
      const role = await scopedRole(db, connection, roleForGroups(connection, groups));
      if (!identity || !role) throw new Error('Provisioned account or role unavailable');
      const account = identity.user.role_id === role.id ? identity.user :
        await invalidateSessions(db, identity.user_id, { role_id: role.id });
      await put(db, connection.slug, 'handoff', ticket, {
        userId: account.id, revision: account.session_version, proof: flow.proof,
      }, 60000);
    });
    target.hash = new URLSearchParams({ sso: ticket, connection: connection.slug }).toString();
  } catch (error) {
    logInternalError('[sso] sign-in was rejected', error);
    target.hash = 'sso_error=1';
  }
  return res.redirect(303, target.href);
}

router.get('/:slug/callback', callback);
router.post('/:slug/callback', express.urlencoded({ extended: false, limit: '256kb' }), callback);

router.post('/:slug/complete', async (req, res) => {
  const { ticket, proof } = req.body || {};
  if (typeof ticket !== 'string' || !codePattern.test(ticket) ||
      typeof proof !== 'string' || !codePattern.test(proof)) {
    return res.status(400).json({ error: 'Single sign-on session is invalid' });
  }
  try {
    const connection = getConnection(req.params.slug);
    if (!connection) return res.status(404).json({ error: 'SSO connection unavailable' });
    const result = await prisma.$transaction(async (db) => {
      const handoff = await consume(db, connection.slug, 'handoff', ticket);
      if (!handoff || handoff.proof !== hashToken(proof)) return null;
      const account = await db.user.findFirst({
        where: { id: handoff.userId, ...userBinding(connection), active: true,
          session_version: handoff.revision, federated_identity: { connection: connection.slug } },
        select: { id: true, email: true, session_version: true, role_id: true },
      });
      if (!account || !await scopedRole(db, connection, account.role_id)) return null;
      await audit.write(db, { user: { user_id: account.id, email: account.email, org_id: connection.orgId,
        workspace_id: connection.workspaceId }, headers: req.headers, ip: req.ip }, 'login.success',
      { type: 'user', id: account.id }, { provider: connection.protocol });
      return issueSession(account, db);
    });
    if (!result) return res.status(401).json({ error: 'Single sign-on authorization expired. Start again.' });
    return res.json(result);
  } catch (error) {
    logInternalError('[sso] could not finish sign-in', error);
    return res.status(500).json({ error: 'Could not complete single sign-on' });
  }
});

module.exports = router;
