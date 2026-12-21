const axios = require('axios');
const { createHash } = require('node:crypto');

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 1000;
const MAX_PAGES = 80;
const MAX_TEXT = 512 * 1024;
const MAX_SNAPSHOT_TEXT = 16 * 1024 * 1024;
const publishedAccess = Object.freeze({ visibility: 'workspace-published' });

function client(renew, baseURL, options = {}) {
  const http = axios.create({
    baseURL, timeout: 25000, maxRedirects: 0, maxContentLength: 10 * 1024 * 1024, ...options,
  });
  http.interceptors.request.use(async (config) => {
    await renew();
    return config;
  });
  return http;
}

function bearer(token) {
  if (typeof token !== 'string' || !token || /[^\x21-\x7e]/.test(token)) {
    throw new Error('Provider returned invalid credentials');
  }
  return { Authorization: 'Bearer ' + token };
}

async function* pages(load) {
  const seen = new Set();
  let cursor;
  for (let i = 0; i < MAX_PAGES; i++) {
    const { items, next } = await load(cursor);
    if (!Array.isArray(items) || (next != null &&
        (typeof next !== 'string' || !next || next.length > 12000 || seen.has(next)))) {
      throw new Error('The provider returned an incomplete snapshot');
    }
    yield items;
    if (next == null) return;
    seen.add(next);
    cursor = next;
  }
  throw new Error('The provider snapshot has too many pages');
}

function fileName(label, id, extension) {
  if (typeof id !== 'string' || !id || id.length > 300) throw new Error('The provider returned an invalid record ID');
  const display = String(label ?? '').replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
    .trim().slice(0, 115).replace(/^[.]+|[. ]+$/g, '') || 'Source record';
  const suffix = createHash('sha256').update(id).digest('hex').slice(0, 20);
  return display + ' (' + suffix + ')' + extension;
}

function textFile(id, title, text) {
  const buffer = Buffer.from(title + '\n\n' + text, 'utf8');
  if (buffer.length > MAX_TEXT) throw new Error('A provider record exceeds the 512 KiB text limit');
  return { id, path: fileName(title, id, '.txt'), version: createHash('sha256').update(buffer).digest('hex'),
           access: publishedAccess, buffer };
}

function pushFile(files, file) {
  if (files.length >= MAX_FILES) throw new Error('The provider snapshot exceeds 1,000 files');
  files.push(file);
}

function textSnapshot() {
  let bytes = 0;
  const files = [];
  return {
    files,
    add(file) {
      bytes += file.buffer.length;
      if (bytes > MAX_SNAPSHOT_TEXT) throw new Error('The provider snapshot exceeds the 16 MiB text limit');
      pushFile(files, file);
    },
  };
}

function binaryFile(item, extension) {
  if (typeof item.version !== 'string' || !item.version || !Number.isSafeInteger(item.size) ||
      item.size < 0 || item.size > MAX_BYTES) {
    throw new Error('The provider returned a file with an unsupported size or revision');
  }
  return { ...item, path: fileName(item.name.slice(0, -extension.length), item.id, extension), access: publishedAccess };
}

module.exports = { MAX_BYTES, MAX_TEXT, MAX_SNAPSHOT_TEXT, client, bearer, pages, textFile, textSnapshot, pushFile, binaryFile };
