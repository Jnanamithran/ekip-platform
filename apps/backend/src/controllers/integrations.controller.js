const { logInternalError } = require('../utils/logging');
const path = require('path');
const { randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { hashToken } = require('../utils/refreshToken');
const { google } = require('googleapis');
const { PrismaClient } = require('@prisma/client');
const audit = require('../utils/audit');
const {
  encryptToken,
  decryptToken,
} = require('../utils/integrationSecurity');
const { ingestDocument } = require('./ai.controller');
const {
  validateAllowedRoleIds,
  validateDocumentDepartment,
} = require('../services/documentAuthorization');

const prisma = new PrismaClient();

const PROVIDER = 'google';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'; // read-only
const MAX_FILES_PER_IMPORT = 5;
const MAX_FILE_BYTES = 50 * 1024 * 1024; // same limit as normal uploads
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

// Only the file types EKIP can ingest
const MIME_TO_EXT = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv',
  'text/plain': '.txt',
};

function newOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function frontendBase() {
  return (process.env.FRONTEND_ORIGINS || process.env.FRONTEND_ORIGIN || 'http://localhost:5173')
    .split(',')[0]
    .trim();
}

const tokenKey = (userId) => ({ user_id_provider: { user_id: userId, provider: PROVIDER } });

// Builds a Drive client for this user from their stored (encrypted) tokens.
// Returns null if they have not connected Google Drive.
async function getDrive(userId, credential) {
  const record = credential || await prisma.integrationToken.findUnique({ where: tokenKey(userId) });
  if (!record) return null;

  const client = newOAuthClient();
  client.setCredentials({
    access_token: decryptToken(record.access_token),
    refresh_token: record.refresh_token ? decryptToken(record.refresh_token) : undefined,
    expiry_date: record.expires_at ? record.expires_at.getTime() : undefined,
  });

  // Google refreshes the access token automatically; save the new one (encrypted)
  client.on('tokens', (t) => {
    if (!t.access_token) return;
    prisma.integrationToken
      .updateMany({
        where: { user_id: userId, provider: PROVIDER, connection_revision: record.connection_revision },
        data: {
          access_token: encryptToken(t.access_token),
          expires_at: t.expiry_date ? new Date(t.expiry_date) : null,
          ...(t.refresh_token && { refresh_token: encryptToken(t.refresh_token) }),
        },
      })
      .catch((e) => logInternalError('[integrations] could not save refreshed token', e));
  });

  return google.drive({ version: 'v3', auth: client });
}

function isConnectionExpired(err) {
  return String(err?.message || '').includes('invalid_grant') || err?.code === 401;
}

async function removeDriveConnection(userId) {
  return prisma.$transaction(async (db) => {
    const { count } = await db.integrationToken.deleteMany({ where: { user_id: userId, provider: PROVIDER } });
    if (!count) return 0;
    const sources = await db.connectorSource.findMany({
      where: { owner_id: userId, kind: 'drive' }, select: { id: true },
    });
    const ids = sources.map(({ id }) => id);
    if (ids.length) {
      await db.connectorSource.updateMany({
        where: { id: { in: ids } },
        data: { lease_id: null, lease_until: null },
      });
      await db.document.updateMany({
        where: { source_acl_source_id: { in: ids }, source_acl_expires_at: { not: null } },
        data: { source_acl_expires_at: null, access_version: { increment: 1 } },
      });
    }
    return count;
  });
}

async function replyReconnect(res, userId) {
  await removeDriveConnection(userId);
  return res.status(400).json({
    error: 'Google Drive connection expired. Please reconnect.',
    code: 'GOOGLE_RECONNECT_REQUIRED',
  });
}

const driveFlow = (userId) => ({ connection: 'drive-google', purpose: `oauth-connect:${userId}` });
const browserProof = /^[A-Za-z0-9_-]{43}$/;
const proofDigest = /^[a-f0-9]{64}$/;
const oauthCode = (value) => typeof value === 'string' && value.length > 0 && value.length <= 2048;

async function connect(req, res, next) {
  const { challenge } = req.query;
  if (typeof challenge !== 'string' || !proofDigest.test(challenge)) {
    return res.status(400).json({ error: 'Start Drive setup from your EKIP browser tab.' });
  }
  const state = randomBytes(32).toString('base64url');
  try {
    const flow = driveFlow(req.user.user_id);
    await prisma.ssoExchange.deleteMany({
      where: {
        connection: 'drive-google',
        purpose: { startsWith: 'oauth-connect:' },
        expires_at: { lte: new Date() },
      },
    });
    await prisma.ssoExchange.deleteMany({ where: flow });
    await prisma.ssoExchange.create({ data: {
      ...flow, digest: hashToken(state), expires_at: new Date(Date.now() + 10 * 60 * 1000),
      payload: {
        challenge, user_id: req.user.user_id, org_id: req.user.org_id,
        workspace_id: req.user.workspace_id, session_version: req.sessionVersion,
      },
    } });
    const url = newOAuthClient().generateAuthUrl({
      access_type: 'offline', prompt: 'consent', scope: [DRIVE_SCOPE], state,
    });
    return res.set('Cache-Control', 'no-store').json({ url, state });
  } catch (error) {
    return next(error);
  }
}

function callback(req, res) {
  const { code, state, error } = req.query;
  const back = new URL('/integrations', frontendBase());
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (error) {
    back.searchParams.set('error', 'access_denied');
  } else if (oauthCode(code) && typeof state === 'string' && browserProof.test(state)) {
    back.hash = new URLSearchParams({ drive_code: code, drive_state: state }).toString();
  } else {
    back.searchParams.set('error', 'invalid_connection');
  }
  return res.redirect(back.href);
}

async function completeDriveConnection(req, res) {
  const { state, proof, code } = req.body || {};
  const invalid = () => res.status(400).json({ error: 'Start Drive setup again from this browser tab.' });
  if (![state, proof].every((value) => typeof value === 'string' && browserProof.test(value)) || !oauthCode(code)) {
    return invalid();
  }
  try {
    const { user_id, org_id, workspace_id } = req.user;
    const where = { ...driveFlow(user_id), digest: hashToken(state), expires_at: { gt: new Date() } };
    const flow = await prisma.ssoExchange.findFirst({ where });
    const saved = flow?.payload;
    if (!saved || saved.user_id !== user_id || saved.org_id !== org_id || saved.workspace_id !== workspace_id ||
        saved.session_version !== req.sessionVersion || typeof saved.challenge !== 'string' ||
        !proofDigest.test(saved.challenge) ||
        !timingSafeEqual(Buffer.from(saved.challenge, 'hex'), Buffer.from(hashToken(proof), 'hex'))) {
      return invalid();
    }
    const consumed = await prisma.ssoExchange.deleteMany({ where });
    if (!consumed.count) return invalid();

    const { tokens } = await newOAuthClient().getToken(code);
    if (!tokens.access_token) throw new Error('Missing Drive access token');
    const data = {
      connection_revision: randomUUID(),
      drive_permission_id: null, drive_org_id: null, drive_workspace_id: null,
      access_token: encryptToken(tokens.access_token),
      expires_at: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      ...(tokens.refresh_token && { refresh_token: encryptToken(tokens.refresh_token) }),
    };
    await prisma.integrationToken.upsert({
      where: tokenKey(user_id),
      update: data,
      create: { user_id, provider: PROVIDER, ...data },
    });
    await audit.log(req, 'drive.connect', { type: 'integration', id: PROVIDER });
    return res.set('Cache-Control', 'no-store').json({ connected: true });
  } catch (error) {
    logInternalError('[integrations] Drive completion failed', error);
    return res.status(502).json({ error: 'Could not connect Google Drive. Start setup again.' });
  }
}

// GET /integrations/google/status
async function status(req, res) {
  const record = await prisma.integrationToken.findUnique({
    where: tokenKey(req.user.user_id),
    select: { id: true, drive_permission_id: true, drive_org_id: true, drive_workspace_id: true },
  });
  res.json({ connected: Boolean(record), identity_verified: Boolean(record?.drive_permission_id &&
    record.drive_org_id === req.user.org_id && record.drive_workspace_id === req.user.workspace_id) });
}

async function verifyDriveIdentity(req, res) {
  try {
    const record = await prisma.integrationToken.findUnique({ where: tokenKey(req.user.user_id) });
    if (!record) return res.status(409).json({ error: 'Connect Google Drive first' });
    const drive = await getDrive(req.user.user_id, record);
    const identity = (await drive.about.get({ fields: 'user(permissionId)' }, { timeout: 30000 })).data.user?.permissionId;
    if (typeof identity !== 'string' || !identity || identity.length > 250) {
      return res.status(502).json({ error: 'Google Drive could not verify the connected identity' });
    }
    const updated = await prisma.integrationToken.updateMany({
      where: { user_id: req.user.user_id, provider: PROVIDER, connection_revision: record.connection_revision },
      data: {
        drive_permission_id: identity, drive_org_id: req.user.org_id, drive_workspace_id: req.user.workspace_id,
      },
    });
    if (!updated.count) return res.status(409).json({ error: 'Drive connection changed. Verify it again.' });
    return res.json({ identity_verified: true });
  } catch (error) {
    if (isConnectionExpired(error)) return replyReconnect(res, req.user.user_id);
    logInternalError('[integrations] Drive identity verification failed', error);
    return res.status(502).json({ error: 'Could not verify the connected Drive identity' });
  }
}

function driveParentQuery(parentId) {
  const id = typeof parentId === 'string' && parentId ? parentId : 'root';
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error('Invalid Google Drive folder ID');
  }
  return `'${id}' in parents and trashed=false`;
}

async function downloadDriveFile(drive, fileId, maxBytes = MAX_FILE_BYTES, sharedDrives = false) {
  const response = await drive.files.get(
    { fileId, alt: 'media', ...(sharedDrives && { supportsAllDrives: true }) },
    { responseType: 'stream', ...(sharedDrives && { timeout: 30000 }) }
  );
  const chunks = [];
  let size = 0;

  for await (const chunk of response.data) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      response.data.destroy();
      const error = new Error('File is larger than 50 MB');
      error.code = 'DRIVE_FILE_TOO_LARGE';
      throw error;
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks, size);
}

async function listFolders(req, res) {
  try {
    const drive = await getDrive(req.user.user_id);
    if (!drive) return res.status(400).json({ error: 'Google Drive not connected.' });

    const response = await drive.files.list({
      q: `${driveParentQuery(req.query.parent_id)} and mimeType='${FOLDER_MIME_TYPE}'`,
      fields: 'nextPageToken, files(id, name, mimeType, modifiedTime)',
      orderBy: 'name',
      pageSize: 50,
      pageToken: req.query.page_token ? String(req.query.page_token) : undefined,
    });
    res.json({ folders: response.data.files, next_page_token: response.data.nextPageToken || null });
  } catch (err) {
    if (isConnectionExpired(err)) return replyReconnect(res, req.user.user_id);
    if (err.message === 'Invalid Google Drive folder ID') {
      return res.status(400).json({ error: err.message });
    }
    logInternalError('[integrations] folder listing failed', err);
    res.status(500).json({ error: 'Failed to list Google Drive folders' });
  }
}

// GET /integrations/google/files (optional ?parent_id=...&page_token=...)
async function listFiles(req, res) {
  try {
    const drive = await getDrive(req.user.user_id);
    if (!drive) return res.status(400).json({ error: 'Google Drive not connected.' });

    const mimeQuery = Object.keys(MIME_TO_EXT)
      .map((mimeType) => `mimeType='${mimeType}'`)
      .join(' or ');
    const response = await drive.files.list({
      q: `${driveParentQuery(req.query.parent_id)} and (${mimeQuery})`,
      fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, size)',
      orderBy: 'name',
      pageSize: 50,
      pageToken: req.query.page_token ? String(req.query.page_token) : undefined,
    });
    res.json({ files: response.data.files, next_page_token: response.data.nextPageToken || null });
  } catch (err) {
    if (isConnectionExpired(err)) return replyReconnect(res, req.user.user_id);
    if (err.message === 'Invalid Google Drive folder ID') {
      return res.status(400).json({ error: err.message });
    }
    logInternalError('[integrations] list failed', err);
    res.status(500).json({ error: 'Failed to list Google Drive files' });
  }
}

async function listFolderFiles(drive, folderId, foundFiles, visitedFolders, folderPath = '') {
  if (visitedFolders.has(folderId)) return;
  visitedFolders.add(folderId);
  let pageToken;
  do {
    const response = await drive.files.list({
      q: driveParentQuery(folderId),
      fields: 'nextPageToken, files(id, name, mimeType, size)',
      pageSize: 100,
      pageToken,
    });
    for (const item of response.data.files || []) {
      if (item.mimeType === FOLDER_MIME_TYPE) {
        await listFolderFiles(
          drive,
          item.id,
          foundFiles,
          visitedFolders,
          [folderPath, item.name].filter(Boolean).join('/')
        );
      } else if (MIME_TO_EXT[item.mimeType]) {
        foundFiles.push({ ...item, folder_path: folderPath });
      }
      if (foundFiles.length > MAX_FILES_PER_IMPORT) return;
    }
    pageToken = response.data.nextPageToken;
  } while (pageToken && foundFiles.length <= MAX_FILES_PER_IMPORT);
}

// POST /integrations/google/import
// Body: { files: [{ file_id, is_folder, allowed_role_ids: [...], department_id?: string }], department_id?: string, folder_mappings?: { [folderId]: departmentId } }
async function importFiles(req, res) {
  const { files, department_id, folder_mappings } = req.body || {};

  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES_PER_IMPORT) {
    return res.status(400).json({ error: `Send between 1 and ${MAX_FILES_PER_IMPORT} files` });
  }

  const validatedFiles = [];
  for (const f of files) {
    if (
      !f || typeof f.file_id !== 'string' || !f.file_id ||
      !/^[A-Za-z0-9_-]+$/.test(f.file_id) ||
      (f.is_folder !== undefined && typeof f.is_folder !== 'boolean')
    ) {
      return res.status(400).json({
        error: 'Each selection needs a valid file_id and optional is_folder flag',
      });
    }
    const targetDeptId = (typeof f.department_id === 'string' && f.department_id.trim()) ||
      (folder_mappings && typeof folder_mappings[f.file_id] === 'string' && folder_mappings[f.file_id].trim()) ||
      (typeof department_id === 'string' && department_id.trim()) ||
      undefined;
    if (!targetDeptId) {
      return res.status(400).json({ error: `A department is required for ${f.file_id}` });
    }
    const department = await validateDocumentDepartment(prisma, req.user, targetDeptId);
    if (department.error) {
      return res.status(department.status).json({ error: department.error });
    }
    const access = await validateAllowedRoleIds(
      prisma,
      f.allowed_role_ids || [req.user.role_id],
      req.user,
      department.departmentId
    );
    if (access.error) return res.status(400).json({ error: access.error });

    validatedFiles.push({
      ...f,
      allowed_role_ids: access.roleIds,
      department_id: department.departmentId,
    });
  }

  try {
    const drive = await getDrive(req.user.user_id);
    if (!drive) return res.status(400).json({ error: 'Google Drive not connected.' });

    const selectionsToImport = [];
    for (const selection of validatedFiles) {
      const metadata = (
        await drive.files.get({
          fileId: selection.file_id,
          fields: 'id, name, mimeType, size',
        })
      ).data;
      if (selection.is_folder) {
        if (metadata.mimeType !== FOLDER_MIME_TYPE) {
          return res.status(400).json({ error: `${metadata.name} is not a Google Drive folder` });
        }
        const folderFiles = [];
        await listFolderFiles(drive, metadata.id, folderFiles, new Set(), metadata.name);
        if (folderFiles.length > MAX_FILES_PER_IMPORT) {
          return res.status(400).json({
            error: `Folder "${metadata.name}" contains more than ${MAX_FILES_PER_IMPORT} supported files; select a smaller folder`,
          });
        }
        selectionsToImport.push(
          ...folderFiles.map((file) => ({
            file,
            allowed_role_ids: selection.allowed_role_ids,
            department_id: selection.department_id,
            folder_path: file.folder_path,
          }))
        );
      } else {
        if (!MIME_TO_EXT[metadata.mimeType]) {
          return res.status(400).json({ error: `Unsupported file type: ${metadata.name}` });
        }
        selectionsToImport.push({
          file: metadata,
          allowed_role_ids: selection.allowed_role_ids,
          department_id: selection.department_id,
          folder_path: '',
        });
      }
      if (selectionsToImport.length > MAX_FILES_PER_IMPORT) {
        return res.status(400).json({
          error: `Select no more than ${MAX_FILES_PER_IMPORT} supported files per import`,
        });
      }
    }

    // Validate all selections before downloading any content.
    const results = [];
    for (const selection of selectionsToImport) {
      try {
        const meta = selection.file;
        const ext = MIME_TO_EXT[meta.mimeType];
        if (Number(meta.size) > MAX_FILE_BYTES) {
          results.push({ file_id: meta.id, status: 'error', error: 'File is larger than 50 MB' });
          continue;
        }

        const buffer = await downloadDriveFile(drive, meta.id);

        const { status: code, body } = await ingestDocument({
          user: req.user,
          auditRequest: req,
          buffer,
          filename: path.parse(meta.name).name + ext,
          allowedRoleIds: selection.allowed_role_ids,
          departmentId: selection.department_id,
          folderPath: selection.folder_path,
          sourceKind: 'drive',
        });
        if (code >= 200 && code < 300) {
          await audit.log(req, 'drive.import', { type: 'document', id: body.document_id });
        }

        results.push(
          code >= 200 && code < 300
            ? { file_id: meta.id, filename: meta.name, ...body, status: 'success' }
            : { file_id: meta.id, filename: meta.name, status: 'error', error: body.error }
        );
      } catch (err) {
        if (isConnectionExpired(err)) return replyReconnect(res, req.user.user_id);
        if (err.code === 'DRIVE_FILE_TOO_LARGE') {
          results.push({ file_id: selection.file.id, status: 'error', error: err.message });
          continue;
        }
        logInternalError('[integrations] import failed for one file', err);
        results.push({ file_id: selection.file.id, status: 'error', error: 'Could not import this file' });
      }
    }

    res.json({
      results,
      imported_count: results.filter((result) => result.status === 'success').length,
      skipped_count: results.filter((result) => result.status === 'error').length,
    });
  } catch (err) {
    logInternalError('[integrations] import failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// DELETE /integrations/google/disconnect
async function disconnect(req, res) {
  try {
    const count = await removeDriveConnection(req.user.user_id);
    if (count > 0) {
      await audit.log(req, 'drive.disconnect', { type: 'integration', id: PROVIDER });
    }
    res.json({ message: 'Google Drive disconnected.' });
  } catch (err) {
    logInternalError('[integrations] disconnect failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

module.exports = {
  connect,
  callback,
  completeDriveConnection,
  status,
  listFolders,
  listFiles,
  importFiles,
  disconnect,
  downloadDriveFile,
  getDrive,
  driveParentQuery,
  MIME_TO_EXT,
  FOLDER_MIME_TYPE,
  verifyDriveIdentity,
};
