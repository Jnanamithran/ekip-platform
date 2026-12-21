const { extname } = require('node:path');
const { MAX_BYTES, client, bearer, pages, pushFile, binaryFile } = require('./remoteConnectorHttp');

const encode = encodeURIComponent;

async function sharepoint(config, credentials, renew, validFile) {
  const auth = client(renew, 'https://login.microsoftonline.com');
  const { data: session } = await auth.post('/' + config.tenant_id + '/oauth2/v2.0/token', new URLSearchParams({
    client_id: config.client_id, client_secret: credentials.client_secret,
    scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
  }));
  const origin = 'https://graph.microsoft.com';
  const graph = client(renew, origin, { headers: bearer(session.access_token) });
  const drive = '/v1.0/drives/' + encode(config.drive_id);
  const itemPath = (id) => drive + '/items/' + encode(id);
  const download = client(renew, 'https://' + config.download_host, { maxContentLength: MAX_BYTES, responseType: 'arraybuffer' });
  const select = 'id,name,size,eTag,file,folder,remoteItem';
  return {
    async discover() {
      const rootPath = config.folder_id === 'root' ? drive + '/root' : itemPath(config.folder_id);
      const { data: root } = await graph.get(rootPath, { params: { $select: select } });
      if (!root.folder || root.remoteItem || typeof root.id !== 'string') {
        throw new Error('The SharePoint folder is unavailable');
      }
      const folders = [root.id];
      const visited = new Set();
      const files = [];
      let count = 0;
      while (folders.length) {
        const id = folders.pop();
        if (visited.has(id)) throw new Error('The SharePoint folder tree changed during discovery');
        visited.add(id);
        const children = itemPath(id) + '/children';
        for await (const entries of pages(async (next) => {
          const { data } = await graph.get(children + (next || ''), {
            params: next ? undefined : { $select: select, $top: 200 },
          });
          const link = data['@odata.nextLink'];
          const url = link ? new URL(link) : null;
          if (url && (url.origin !== origin || url.username || url.password ||
              decodeURIComponent(url.pathname) !== decodeURIComponent(children) || !url.search)) {
            throw new Error('Graph returned an invalid continuation for the selected folder');
          }
          return { items: data.value, next: url?.search };
        })) {
          for (const item of entries) {
            if (++count > 10000) throw new Error('The SharePoint source exceeds 10,000 entries');
            if (item.remoteItem) continue;
            if (typeof item.id !== 'string' || !item.id || typeof item.name !== 'string') {
              throw new Error('SharePoint returned an item without its ID or name');
            }
            if (item.folder) folders.push(item.id);
            if (!item.file || !validFile(item.name)) continue;
            pushFile(files, binaryFile({
              id: item.id, name: item.name, size: item.size, version: item.eTag,
            }, extname(item.name)));
          }
        }
      }
      return files;
    },
    async read(file) {
      const path = itemPath(file.id);
      const response = await graph.get(path + '/content', { validateStatus: (status) => status === 302 });
      const url = new URL(response.headers.location);
      if (url.origin !== 'https://' + config.download_host || url.username || url.password || url.hash) {
        throw new Error('SharePoint returned a download outside the configured tenant host');
      }
      const { data: bytes } = await download.get(url.href);
      const { data: current } = await graph.get(path, { params: { $select: 'eTag,size' } });
      if (current.eTag !== file.version || current.size !== file.size || bytes.length !== file.size) {
        throw new Error('The SharePoint file changed during synchronization');
      }
      return Buffer.from(bytes);
    },
  };
}

async function dropbox(config, credentials, renew, validFile) {
  const auth = client(renew, 'https://api.dropboxapi.com', {
    auth: { username: credentials.app_key, password: credentials.app_secret },
  });
  const { data: session } = await auth.post('/oauth2/token', new URLSearchParams({
    grant_type: 'refresh_token', refresh_token: credentials.refresh_token,
  }));
  const headers = bearer(session.access_token);
  const http = client(renew, 'https://api.dropboxapi.com/2', { headers });
  const download = client(renew, 'https://content.dropboxapi.com/2', {
    headers, maxContentLength: MAX_BYTES, responseType: 'arraybuffer',
  });
  return {
    async discover() {
      const files = [];
      let count = 0;
      for await (const entries of pages(async (cursor) => {
        const { data } = cursor
          ? await http.post('/files/list_folder/continue', { cursor })
          : await http.post('/files/list_folder', { path: config.folder_path, recursive: true, limit: 500 });
        if (typeof data.has_more !== 'boolean' || (data.has_more && !data.cursor)) {
          throw new Error('Dropbox returned an incomplete folder listing');
        }
        return { items: data.entries, next: data.has_more ? data.cursor : undefined };
      })) {
        for (const item of entries) {
          if (++count > 10000) throw new Error('The Dropbox source exceeds 10,000 entries');
          if (item['.tag'] !== 'file' || !validFile(item.name)) continue;
          if (item.is_downloadable === false) continue;
          pushFile(files, binaryFile({
            id: item.id, name: item.name, size: item.size, version: item.rev,
          }, extname(item.name)));
        }
      }
      return files;
    },
    async read(file) {
      const response = await download.post('/files/download', undefined, {
        headers: { 'Dropbox-API-Arg': JSON.stringify({ path: file.id }) },
      });
      const metadata = JSON.parse(response.headers['dropbox-api-result']);
      if (metadata.id !== file.id || metadata.rev !== file.version ||
          metadata.size !== file.size || response.data.length !== file.size) {
        throw new Error('The Dropbox file changed during synchronization');
      }
      return Buffer.from(response.data);
    },
  };
}

module.exports = { sharepoint, dropbox };
