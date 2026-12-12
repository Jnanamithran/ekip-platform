const { logInternalError } = require('../utils/logging');
const { verifyAccessToken } = require('../utils/jwt');
const { PrismaClient } = require('@prisma/client');
const { principalSelect, principalFromUser } = require('../services/userPrincipal');

const prisma = new PrismaClient();

// Runs before any protected route. Reads the token, checks it,
// and attaches the user's identity to req.user.
async function authenticate(req, res, next) {
  // Tokens arrive as:  Authorization: Bearer <token>
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Missing or malformed token' });
  }

  try {
    const claims = verifyAccessToken(token);
    if (typeof claims.user_id !== 'string') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const user = await prisma.user.findUnique({
      where: { id: claims.user_id },
      select: principalSelect,
    });
    if (!user || !user.active) {
      return res.status(401).json({ error: 'Invalid or inactive account' });
    }
    const principal = principalFromUser(user);
    if (principal.role_scope_review_required && !principal.is_owner) {
      return res.status(403).json({
        error: 'Your role needs organization Owner review before it can be used',
        code: 'ROLE_SCOPE_REVIEW_REQUIRED',
      });
    }
    req.user = principal;
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    logInternalError('[auth] request authentication failed', err);
    return res.status(500).json({ error: 'Could not authenticate request' });
  }
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (
      !req.user ||
      (permission === 'workspace:manage' &&
        req.user.role_scope === 'department' &&
        !req.user.is_owner) ||
      (!req.user.is_owner && !req.user.permissions.includes(permission))
    ) {
      return res.status(403).json({ error: 'You do not have permission to do this' });
    }
    next();
  };
}

function requireAnyPermission(...permissions) {
  return (req, res, next) => {
    const effectivePermissions = permissions.filter(
      (permission) => !(
        permission === 'workspace:manage' &&
        req.user?.role_scope === 'department' &&
        !req.user.is_owner
      )
    );
    if (
      !req.user ||
      (!req.user.is_owner &&
        !effectivePermissions.some((permission) => req.user.permissions.includes(permission)))
    ) {
      return res.status(403).json({ error: 'You do not have permission to do this' });
    }
    next();
  };
}

module.exports = { authenticate, requirePermission, requireAnyPermission };
