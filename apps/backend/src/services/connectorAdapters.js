const axios = require('axios');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { folderSegments } = require('./documentFolders');

const MAX_BYTES = 50 * 1024 * 1024;
const expectedTypes = new Set(['.pdf', '.docx', '.xlsx', '.csv', '.txt']);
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

const adapters = Object.freeze({ folder: localFolder, github });

module.exports = { adapters, offline, validFile };
