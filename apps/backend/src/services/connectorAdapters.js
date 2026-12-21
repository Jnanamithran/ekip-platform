const axios = require('axios');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { folderSegments } = require('./documentFolders');
const { drivePermissionSnapshot } = require('./drivePermissions');
const { openCredentials } = require('./remoteConnectorConfig');
const remoteProviders = { ...require('./remoteTextConnectors'), ...require('./remoteFileConnectors') };

const MAX_BYTES = 50 * 1024 * 1024;
const expectedTypes = new Set(['.pdf', '.docx', '.xlsx', '.csv', '.txt', '.pptx', '.md', '.markdown']);
const validFile = (name) => typeof name === 'string' && !name.includes('\\') &&
  expectedTypes.has(path.extname(name).toLowerCase()) && !!folderSegments(name)?.length;

function offline() {
  return ['1', 'true', 'yes'].includes(String(process.env.EKIP_OFFLINE).toLowerCase());
}

function within(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

function fileRevision(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String).join(':');
}

async function localFolder(source) {
  const { workspace_id, configuration } = source;
  const configuredRoot = process.env.EKIP_CONNECTOR_ROOT;
  const segments = folderSegments(configuration.directory);
  if (!configuredRoot || !segments) throw new Error('The workspace connector directory is not configured');
  const base = await fs.realpath(configuredRoot);
  const mount = path.join(base, workspace_id);
  const workspace = await fs.realpath(mount);
  const root = await fs.realpath(path.join(workspace, ...segments));
  if (path.relative(mount, workspace) || workspace === base || !within(base, workspace) || !within(workspace, root)) {
    throw new Error('Connector directory must be inside the workspace mount');
  }
  return {
    async discover() {
      const files = [];
      const dirs = [{ folder: root, relative: '' }];
      let seen = 0;
      while (dirs.length) {
        const { folder, relative } = dirs.pop();
        const canonical = await fs.realpath(folder);
        if (!within(root, canonical)) throw new Error('Connector directory moved outside the workspace mount');
        for (const entry of await fs.readdir(canonical, { withFileTypes: true })) {
          if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
          if (++seen > 10000) throw new Error('The folder snapshot exceeded 10,000 entries');
          const relativePath = relative ? relative + '/' + entry.name : entry.name;
          if (!folderSegments(relativePath)) continue;
          const full = path.join(canonical, entry.name);
          if (entry.isDirectory()) dirs.push({ folder: full, relative: relativePath });
          if (!entry.isFile() || !validFile(relativePath)) continue;
          const stat = await fs.lstat(full, { bigint: true });
          if (!stat.isFile()) throw new Error('Source file changed during discovery');
          files.push({ id: relativePath, path: relativePath, version: fileRevision(stat),
                       access: { visibility: 'operator-mounted' } });
        }
      }
      return files;
    },
    async read(file) {
      const canonical = await fs.realpath(path.join(root, ...folderSegments(file.path)));
      if (!within(root, canonical)) throw new Error('Source file moved outside its workspace mount');
      const handle = await fs.open(canonical, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const current = await handle.stat({ bigint: true });
        const actual = await fs.realpath(canonical);
        const resolved = await fs.stat(actual, { bigint: true });
        if (!within(root, actual) || !current.isFile() || fileRevision(current) !== file.version ||
            fileRevision(resolved) !== file.version || current.size > BigInt(MAX_BYTES)) {
          throw new Error('Source file changed during discovery');
        }
        const buffer = Buffer.alloc(Number(current.size));
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) throw new Error('Source file changed during reading');
          offset += bytesRead;
        }
        if (fileRevision(await handle.stat({ bigint: true })) !== file.version) {
          throw new Error('Source file changed during reading');
        }
        return buffer;
      } finally {
        await handle.close();
      }
    },
  };
}

async function github(source) {
  if (offline()) throw new Error('Online connectors are disabled');
  const { repository, ref } = source.configuration;
  const http = axios.create({
    baseURL: 'https://api.github.com/repos/' + repository,
    timeout: 30000, maxRedirects: 0,
    maxContentLength: 72 * 1024 * 1024,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
  });
  return {
    async discover() {
      const { data: repo } = await http.get('');
      if (repo.private || repo.visibility !== 'public') throw new Error('The GitHub source must be public');
      const { data: snapshot } = await http.get('/git/trees/' + encodeURIComponent(ref || repo.default_branch),
                                                 { params: { recursive: 1 } });
      if (snapshot.truncated || !Array.isArray(snapshot.tree)) throw new Error('The GitHub snapshot is incomplete');
      const files = snapshot.tree.filter((entry) => entry.type === 'blob' && /^100(644|755)$/.test(entry.mode) &&
        validFile(entry.path));
      if (files.some((entry) => !Number.isSafeInteger(entry.size) || entry.size > MAX_BYTES ||
          !/^[a-f0-9]{40}$/.test(entry.sha))) throw new Error('GitHub source contains an unsupported file size or revision');
      return files.map((entry) => ({
        id: entry.path, path: entry.path, version: entry.sha, access: { visibility: 'public' },
      }));
    },
    async read(file) {
      const { data } = await http.get('/git/blobs/' + encodeURIComponent(file.version));
      if (data.sha !== file.version || data.encoding !== 'base64' || data.size > MAX_BYTES ||
          typeof data.content !== 'string') throw new Error('GitHub returned an invalid source blob');
      const bytes = Buffer.from(data.content, 'base64');
      if (bytes.length !== data.size) throw new Error('GitHub returned an incomplete source blob');
      return bytes;
    },
  };
}

function drivePathPart(name, id) {
  const sanitized = String(name || 'Drive file').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').trim().slice(0, 140);
  const label = sanitized.replace(/[. ]+$/, '') || 'Drive file';
  const suffix = require('node:crypto').createHash('sha256').update(id).digest('hex').slice(0, 10);
  return label + ' (' + suffix + ')';
}

async function googleDrive(source) {
  if (offline()) throw new Error('Online connectors are disabled');
  const { getDrive, driveParentQuery, downloadDriveFile, MIME_TO_EXT, FOLDER_MIME_TYPE } =
    require('../controllers/integrations.controller');
  const drive = await getDrive(source.owner_id);
  if (!drive) throw new Error('The source owner must reconnect Google Drive');
  const { folder_id } = source.configuration;
  const options = { timeout: 30000 };
  async function permissionSnapshot(fileId) {
    const rows = [];
    let pageToken;
    let pages = 0;
    try {
      do {
        if (++pages > 10) throw new Error('Drive permissions listing exceeded 10 pages');
        const { data } = await drive.permissions.list({
          fileId, pageToken, pageSize: 100, supportsAllDrives: true,
          fields: 'nextPageToken, permissions(id,type,role,deleted,expirationTime)',
        }, options);
        rows.push(...(data.permissions || []));
        pageToken = data.nextPageToken;
      } while (pageToken);
      return { ...drivePermissionSnapshot(rows, Date.now(), source.interval_secs), complete: true };
    } catch {
      return { identities: [], expiresAt: null, complete: false };
    }
  }
  const metadataFields = 'id, name, mimeType, size, version, driveId, trashed';
  const metadata = async (fileId) => (await drive.files.get({
    fileId, supportsAllDrives: true, fields: metadataFields,
  }, options)).data;

  return {
    async discover() {
      const folder = await metadata(folder_id);
      if (folder.trashed || folder.mimeType !== FOLDER_MIME_TYPE) throw new Error('The Drive folder is unavailable');
      const queue = [{ id: folder.id, prefix: '' }];
      const visited = new Set();
      const files = [];
      let seen = 0;
      while (queue.length) {
        const { id, prefix } = queue.pop();
        if (visited.has(id)) throw new Error('The Drive folder tree changed during discovery');
        visited.add(id);
        let pageToken;
        do {
          const { data } = await drive.files.list({
            q: driveParentQuery(id),
            pageSize: 100,
            pageToken,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
            ...(folder.driveId && { corpora: 'drive', driveId: folder.driveId }),
            fields: 'nextPageToken, incompleteSearch, files(' + metadataFields + ')',
          }, options);
          if (data.incompleteSearch) throw new Error('Google Drive returned incomplete discovery results');
          for (const item of data.files || []) {
            if (++seen > 10000) throw new Error('Drive snapshot exceeded 10,000 entries');
            if (item.mimeType === FOLDER_MIME_TYPE) {
              queue.push({ id: item.id, prefix: prefix + drivePathPart(item.name, item.id) + '/' });
              continue;
            }
            const extension = MIME_TO_EXT[item.mimeType];
            if (!extension) continue;
            if (!item.version || !Number.isSafeInteger(Number(item.size)) || Number(item.size) > MAX_BYTES) {
              throw new Error('Drive source contains a file with an unsupported size or missing revision');
            }
            if (files.length >= 1000) throw new Error('The Drive source exceeded 1,000 supported files');
            const pathPart = drivePathPart(path.parse(item.name || '').name, item.id);
            const relative = prefix + pathPart + extension;
            if (!validFile(relative)) throw new Error('The Drive source path is too long');
            files.push({ id: item.id, path: relative, version: item.version,
                         access: { visibility: 'selected-drive-folder' } });
          }
          pageToken = data.nextPageToken;
        } while (pageToken);
      }
      return files;
    },
    permissionSnapshot,
    async read(file) {
      const data = await downloadDriveFile(drive, file.id, MAX_BYTES, true);
      const current = await metadata(file.id);
      if (current.trashed || current.version !== file.version || Number(current.size) !== data.length) {
        throw new Error('The Drive file changed during synchronization');
      }
      return data;
    },
  };
}

const remoteAdapters = Object.fromEntries(Object.entries(remoteProviders).map(([kind, connect]) => [
  kind, (source, renew) => {
    if (offline()) throw new Error('Online connectors are disabled');
    return connect(source.configuration, openCredentials(source), renew, validFile);
  },
]));

const adapters = Object.freeze({ folder: localFolder, github, drive: googleDrive, ...remoteAdapters });

module.exports = { adapters, offline, validFile };
