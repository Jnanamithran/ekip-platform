const { logInternalError } = require('../utils/logging');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { signAccessToken } = require('../utils/jwt');
const { validatePassword } = require('../utils/passwordPolicy');
const { encryptToken, decryptToken } = require('../utils/integrationSecurity');
const { generateSecret, verifyTotp, buildOtpAuthUri } = require('../utils/totp');
const audit = require('../utils/audit');
const {
  generateRefreshToken,
  hashToken,
  refreshExpiry,
} = require('../utils/refreshToken');

const prisma = new PrismaClient();

// Load a user together with the department -> workspace chain,
// so we can work out org_id
const withOrg = { department: { include: { workspace: true } } };

// Builds the access token with the agreed field names
function buildAccessToken(user) {
  return signAccessToken({
    user_id: user.id,
    ...(user.session_version > 0 && { session_version: user.session_version }),
  });
}

// Creates a refresh token, stores only its hash, returns the real one
async function createRefreshToken(userId, sessionVersion = 0, db = prisma) {
  const token = generateRefreshToken();
  await db.refreshToken.create({
    data: {
      user_id: userId,
      ...(sessionVersion > 0 && { session_version: sessionVersion }),
      token_hash: hashToken(token),
      expires_at: refreshExpiry(),
    },
  });
  return token;
}

async function issueSession(user, db = prisma) {
  return {
    access_token: buildAccessToken(user),
    refresh_token: await createRefreshToken(user.id, user.session_version, db),
  };
}

// Account lockout: after this many failed attempts the account is locked...
const MAX_FAILED_ATTEMPTS = 5;
// ... for this long (15 minutes)
const LOCKOUT_MS = 15 * 60 * 1000;
// Match the bcrypt cost used for account passwords even when no user exists.
const DUMMY_PASSWORD_HASH = '$2b$10$8O7jVAAI8Qc3sKCdkfufX.YBcE3uhpsyCAiG8O7Z50EgP.OjPRBzW';

function rejectLogin(res, reason, details = {}) {
  console.warn('[auth] Login rejected', { reason, ...details });
  return res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
}

function auditLogin(req, user, status, details = {}) {
  const auditRequest = Object.create(req);
  if (user) {
    auditRequest.user = {
      user_id: user.id,
      email: user.email,
      workspace_id: user.department?.workspace_id,
      org_id: user.department?.workspace?.org_id,
    };
  }
  const resource = user ? { type: 'user', id: user.id } : { type: 'user' };
  return audit.log(auditRequest, `login.${status}`, resource, { status, ...details });
}

async function login(req, res) {
  try {
    const { email, password, totp_code: totpCode } = req.body || {};
    if (!email || !password) {
      await auditLogin(req, null, 'failure', { reason: 'missing_credentials' });
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { ...withOrg, federated_identity: { select: { user_id: true } } },
    });
    if (user?.federated_identity) {
      await auditLogin(req, user, 'failure', { reason: 'federated_account' });
      return rejectLogin(res, 'federated_account');
    }

    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_PASSWORD_HASH);
    if (!user) {
      await auditLogin(req, null, 'failure', { reason: 'unknown_email' });
      return rejectLogin(res, 'unknown_email');
    }

    // Locked accounts cannot log in, even with the correct password
    if (user.locked_until && user.locked_until > new Date()) {
      await auditLogin(req, user, 'lockout', { reason: 'account_locked' });
      return rejectLogin(res, 'account_locked', {
        user_id: user.id,
        locked_until: user.locked_until,
      });
    }

    if (!ok) {
      // Count the failure; the 5th one locks the account for 15 minutes
      const failedLoginAttempts = user.locked_until ? 1 : user.failed_login_attempts + 1;
      const data = {
        failed_login_attempts: failedLoginAttempts,
        locked_until: failedLoginAttempts >= MAX_FAILED_ATTEMPTS
          ? new Date(Date.now() + LOCKOUT_MS)
          : null,
      };
      await prisma.user.update({ where: { id: user.id }, data });
      await auditLogin(req, user, data.locked_until ? 'lockout' : 'failure', {
        reason: data.locked_until ? 'lockout_started' : 'wrong_password',
      });
      return rejectLogin(res, 'wrong_password', { user_id: user.id, ...data });
    }

    // Deactivated accounts cannot log in
    if (!user.active) {
      await auditLogin(req, user, 'failure', { reason: 'account_deactivated' });
      return res.status(403).json({
        error: 'Account deactivated. Contact your administrator.',
        code: 'ACCOUNT_DEACTIVATED',
      });
    }

    // If TOTP MFA is enabled, require a valid 6-digit authenticator code
    if (user.mfa_enabled && user.mfa_secret) {
      if (!totpCode) {
        return res.status(401).json({
          error: 'Enter the 6-digit code from your authenticator app.',
          code: 'MFA_REQUIRED',
        });
      }
      const secret = decryptToken(user.mfa_secret);
      if (!verifyTotp(secret, totpCode)) {
        const failedLoginAttempts = user.locked_until ? 1 : user.failed_login_attempts + 1;
        const data = {
          failed_login_attempts: failedLoginAttempts,
          locked_until: failedLoginAttempts >= MAX_FAILED_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_MS)
            : null,
        };
        await prisma.user.update({ where: { id: user.id }, data });
        await auditLogin(req, user, data.locked_until ? 'lockout' : 'failure', {
          reason: data.locked_until ? 'mfa_lockout_started' : 'invalid_mfa_code',
        });
        return res.status(401).json({
          error: 'Invalid verification code.',
          code: 'MFA_INVALID',
        });
      }
    }

    // Successful login — clear any leftover counter or expired lock
    if (user.failed_login_attempts !== 0 || user.locked_until !== null) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failed_login_attempts: 0, locked_until: null },
      });
    }

    const tokens = await issueSession(user);
    await auditLogin(req, user, 'success');
    res.json(tokens);
  } catch (err) {
    logInternalError('[auth] login failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

async function getMe(req, res) {
  const mfa = await prisma.user.findUnique({
    where: { id: req.user.user_id },
    select: { mfa_enabled: true },
  });
  res.json({
    user: {
      user_id: req.user.user_id,
      email: req.user.email,
      role_id: req.user.role_id,
      role: req.user.role,
      role_scope: req.user.role_scope,
      role_department_id: req.user.role_department_id,
      role_scope_review_required: req.user.role_scope_review_required,
      permissions: req.user.permissions,
      is_owner: req.user.is_owner,
      department: req.user.department,
      department_id: req.user.department_id,
      department_ids: req.user.department_ids,
      authorized_department_ids: req.user.authorized_department_ids,
      workspace_id: req.user.workspace_id,
      org_id: req.user.org_id,
      mfa_enabled: Boolean(mfa?.mfa_enabled),
    },
  });
}

async function setupMfa(req, res) {
  const currentPassword = req.body?.current_password;
  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({ error: 'Current password is required' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.user_id },
      select: { id: true, email: true, mfa_enabled: true, password_hash: true,
        federated_identity: { select: { user_id: true } } },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.federated_identity) return res.status(403).json({ error: 'Manage MFA through your identity provider' });
    if (user.mfa_enabled) {
      return res.status(409).json({ error: 'Two-factor authentication is already enabled.' });
    }
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    const secret = generateSecret();
    const result = await prisma.user.updateMany({
      where: { id: user.id, active: true, mfa_enabled: false, password_hash: user.password_hash },
      data: { mfa_secret: encryptToken(secret) },
    });
    if (!result.count) return res.status(409).json({ error: 'Account changed. Try starting MFA setup again.' });
    res.set('Cache-Control', 'no-store').json({
      secret,
      otpauth_uri: buildOtpAuthUri({ secret, email: user.email, issuer: 'EKIP' }),
    });
  } catch (err) {
    logInternalError('[auth] mfa setup failed', err);
    res.status(500).json({ error: 'Could not start MFA setup' });
  }
}

async function enableMfa(req, res) {
  try {
    const { code } = req.body || {};
    const user = await prisma.user.findUnique({
      where: { id: req.user.user_id },
      select: { id: true, mfa_enabled: true, mfa_secret: true },
    });
    if (!user || !user.mfa_secret) {
      return res.status(400).json({ error: 'Start MFA setup first.' });
    }
    if (user.mfa_enabled) {
      return res.status(409).json({ error: 'Two-factor authentication is already enabled.' });
    }
    if (!verifyTotp(decryptToken(user.mfa_secret), code)) {
      return res.status(400).json({ error: 'Invalid 6-digit code. Check your authenticator app clock and try again.' });
    }
    const result = await prisma.user.updateMany({
      where: { id: user.id, active: true, mfa_enabled: false, mfa_secret: user.mfa_secret },
      data: { mfa_enabled: true },
    });
    if (!result.count) return res.status(409).json({ error: 'MFA setup changed. Start setup again.' });
    await audit.log(req, 'auth.mfa_enabled', { type: 'user', id: user.id });
    res.json({ mfa_enabled: true, message: 'Two-factor authentication enabled.' });
  } catch (err) {
    logInternalError('[auth] mfa enable failed', err);
    res.status(500).json({ error: 'Could not enable MFA' });
  }
}

async function disableMfa(req, res) {
  try {
    const { code } = req.body || {};
    const user = await prisma.user.findUnique({
      where: { id: req.user.user_id },
      select: { id: true, mfa_enabled: true, mfa_secret: true },
    });
    if (!user || !user.mfa_enabled || !user.mfa_secret) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled.' });
    }
    if (!verifyTotp(decryptToken(user.mfa_secret), code)) {
      return res.status(400).json({ error: 'Invalid 6-digit verification code.' });
    }
    await prisma.user.update({ where: { id: user.id }, data: { mfa_enabled: false, mfa_secret: null } });
    await audit.log(req, 'auth.mfa_disabled', { type: 'user', id: user.id });
    res.json({ mfa_enabled: false, message: 'Two-factor authentication disabled.' });
  } catch (err) {
    logInternalError('[auth] mfa disable failed', err);
    res.status(500).json({ error: 'Could not disable MFA' });
  }
}

async function changePassword(req, res) {
  const { current_password: currentPassword, new_password: newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ error: 'Current password and new password are required' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.user_id },
      select: { id: true, password_hash: true, session_version: true,
        federated_identity: { select: { user_id: true } } },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.federated_identity) return res.status(403).json({ error: 'Manage your password through your identity provider' });
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    const passwordErrors = validatePassword(newPassword);
    if (passwordErrors.length) {
      return res.status(400).json({ error: `Password: ${passwordErrors.join(' ')}`, code: 'WEAK_PASSWORD' });
    }

    const password_hash = await bcrypt.hash(newPassword, 10);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { password_hash, failed_login_attempts: 0, locked_until: null },
      }),
      prisma.refreshToken.deleteMany({ where: { user_id: user.id } }),
    ]);
    await audit.log(req, 'auth.password_change', { type: 'user', id: user.id });

    res.json({
      ...await issueSession(user),
      message: 'Password changed successfully.',
    });
  } catch (err) {
    logInternalError('[auth] password change failed', err);
    res.status(500).json({ error: 'Could not change password' });
  }
}

// Swap a valid refresh token for a new access token.
// The old refresh token is deleted and a new one issued ("rotation"),
// so a stolen token can only be used once.
async function refresh(req, res) {
  try {
    const { refresh_token } = req.body || {};
    if (!refresh_token) {
      return res.status(400).json({ error: 'refresh_token is required' });
    }

    const record = await prisma.refreshToken.findUnique({
      where: { token_hash: hashToken(refresh_token) },
      include: { user: { include: withOrg } },
    });

    if (!record) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    // Consume the token before rotating it, even if it has expired.
    const { count } = await prisma.refreshToken.deleteMany({ where: { id: record.id } });
    if (count !== 1) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    if (record.expires_at < new Date()) {
      return res.status(401).json({ error: 'Refresh token expired' });
    }
    if (!record.user.active || (record.session_version ?? 0) !== (record.user.session_version ?? 0)) {
      return res.status(403).json({
        error: 'Account deactivated. Contact your administrator.',
        code: 'ACCOUNT_DEACTIVATED',
      });
    }
    // The user is re-read from the database, so a changed role or
    // department shows up in the new access token
    res.json(await issueSession(record.user));
  } catch (err) {
    logInternalError('[auth] session refresh failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// Revokes a refresh token, so it can never be used again
async function logout(req, res) {
  try {
    const { refresh_token } = req.body || {};
    if (!refresh_token) {
      return res.status(400).json({ error: 'refresh_token is required' });
    }

    const record = await prisma.refreshToken.findUnique({
      where: { token_hash: hashToken(refresh_token) },
      select: { id: true, user: { select: { id: true, email: true, ...withOrg } } },
    });
    if (record) {
      const { count } = await prisma.refreshToken.deleteMany({ where: { id: record.id } });
      if (count === 1) {
        const { user } = record;
        req.user = {
          user_id: user.id,
          email: user.email,
          org_id: user.department.workspace.org_id,
          workspace_id: user.department.workspace_id,
        };
        await audit.log(req, 'auth.logout', { type: 'user', id: user.id });
      }
    }

    res.json({ message: 'Logged out' });
  } catch (err) {
    logInternalError('[auth] logout failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

module.exports = { issueSession, login, getMe, refresh, logout, changePassword, setupMfa, enableMfa, disableMfa };
