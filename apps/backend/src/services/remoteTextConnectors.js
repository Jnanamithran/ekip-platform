const { MAX_TEXT, MAX_SNAPSHOT_TEXT, client, bearer, pages, textSnapshot, textFile } = require('./remoteConnectorHttp');

const readText = async (file) => file.buffer;

function adfText(document) {
  if (document == null) return '';
  if (typeof document === 'string') return document;
  const lines = [];
  let visited = 0;
  let length = 0;
  function visit(node, depth) {
    if (!node || typeof node !== 'object' || ++visited > 25000 || depth > 64) {
      throw new Error('Provider text exceeds the document structure limits');
    }
    if (typeof node.text === 'string' || node.type === 'hardBreak') {
      const text = node.text ?? '\n';
      length += text.length;
      if (length > MAX_TEXT) throw new Error('Provider text is too large');
      lines.push(text);
    }
    for (const child of node.content || []) visit(child, depth + 1);
    if (/^(doc|paragraph|heading|codeBlock|listItem|tableRow)$/.test(node.type)) lines.push('\n');
  }
  visit(document, 0);
  return lines.join('').trim();
}

function atlassian(config, credentials, renew, product) {
  return client(renew, 'https://api.atlassian.com/ex/' + product + '/' + config.cloud_id, {
    auth: { username: credentials.email, password: credentials.api_token },
    headers: { Accept: 'application/json' },
  });
}

function jira(config, credentials, renew) {
  const http = atlassian(config, credentials, renew, 'jira');
  return {
    async discover() {
      const snapshot = textSnapshot();
      for await (const issues of pages(async (nextPageToken) => {
        const { data } = await http.post('/rest/api/3/search/jql', {
          jql: 'project = "' + config.project_key + '" ORDER BY key ASC', maxResults: 50, nextPageToken,
          fields: ['summary', 'description', 'status', 'issuetype'],
        });
        if (data.isLast === false && !data.nextPageToken) throw new Error('Jira returned an incomplete issue list');
        return { items: data.issues, next: data.nextPageToken };
      })) {
        for (const issue of issues) {
          if (typeof issue.key !== 'string' || typeof issue.fields?.summary !== 'string') {
            throw new Error('Jira returned an issue without the requested fields');
          }
          const title = issue.key + ' ' + issue.fields.summary;
          const body = [
            'Issue: ' + issue.key, 'Status: ' + (issue.fields.status?.name || ''),
            'Type: ' + (issue.fields.issuetype?.name || ''), '', adfText(issue.fields.description),
          ].join('\n');
          snapshot.add(textFile(issue.id, title, body));
        }
      }
      return snapshot.files;
    },
    read: readText,
  };
}

function confluence(config, credentials, renew) {
  const http = atlassian(config, credentials, renew, 'confluence');
  const path = '/wiki/api/v2/spaces/' + config.space_id + '/pages';
  function nextCursor(data, headers) {
    const link = data._links?.next || /<([^>]+)>\s*;\s*rel="?next"?/i.exec(headers.link || '')?.[1];
    if (!link) return undefined;
    const cursor = new URL(link, 'https://api.atlassian.com').searchParams.get('cursor');
    if (!cursor) throw new Error('Confluence returned a continuation without a cursor');
    return cursor;
  }
  return {
    async discover() {
      const snapshot = textSnapshot();
      for await (const rows of pages(async (cursor) => {
        const { data, headers } = await http.get(path, {
          params: { limit: 25, cursor, status: 'current', 'body-format': 'atlas_doc_format' },
        });
        return { items: data.results, next: nextCursor(data, headers) };
      })) {
        for (const page of rows) {
          const value = page.body?.atlas_doc_format?.value;
          if (typeof page.title !== 'string' || typeof value !== 'string') {
            throw new Error('Confluence returned a page without its requested body');
          }
          const content = value.trim() ? adfText(JSON.parse(value)) : '';
          snapshot.add(textFile(page.id, page.title, 'Confluence page ' + page.id + '\n\n' + content));
        }
      }
      return snapshot.files;
    },
    read: readText,
  };
}

const richText = (parts = []) => parts.map((part) => part.plain_text || '').join('');

function notion(config, credentials, renew) {
  const http = client(renew, 'https://api.notion.com/v1', {
    headers: { ...bearer(credentials.token), 'Notion-Version': '2025-09-03' },
  });
  const pathId = (id) => encodeURIComponent(id);
  return {
    async discover() {
      const snapshot = textSnapshot();
      const visited = new Set();
      let count = 0;
      let textBytes = 0;
      async function walk(blockId, lines, depth) {
        if (typeof blockId !== 'string' || !blockId || visited.has(blockId) || depth > 25) {
          throw new Error('The Notion page tree changed or exceeded the depth limit');
        }
        visited.add(blockId);
        for await (const blocks of pages(async (start_cursor) => {
          const { data } = await http.get('/blocks/' + pathId(blockId) + '/children', { params: { page_size: 100, start_cursor } });
          if (data.has_more && !data.next_cursor) throw new Error('Notion returned an incomplete block list');
          return { items: data.results, next: data.has_more ? data.next_cursor : undefined };
        })) {
          for (const block of blocks) {
            if (++count > 5000) throw new Error('The Notion source exceeds 5,000 blocks');
            if (block.archived || block.in_trash) continue;
            const value = block[block.type];
            if (block.type === 'child_page') {
              const child = [];
              await walk(block.id, child, depth + 1);
              snapshot.add(textFile(block.id, value?.title || 'Notion page', child.join('\n')));
              continue;
            }
            const text = block.type === 'table_row'
              ? (value?.cells || []).map(richText).join(' | ')
              : richText(value?.rich_text || value?.caption);
            if (text) {
              textBytes += Buffer.byteLength(text);
              if (textBytes > MAX_SNAPSHOT_TEXT) throw new Error('The Notion source exceeds the 16 MiB text limit');
              lines.push(text);
            }
            if (block.has_children && !['child_database', 'synced_block', 'link_to_page'].includes(block.type)) {
              await walk(block.id, lines, depth + 1);
            }
          }
        }
      }
      const { data: page } = await http.get('/pages/' + pathId(config.page_id));
      if (page.object !== 'page' || page.archived || page.in_trash || typeof page.id !== 'string') {
        throw new Error('The selected Notion page is unavailable');
      }
      const title = Object.values(page.properties || {}).find((property) => property.type === 'title');
      const lines = [];
      await walk(page.id, lines, 0);
      snapshot.add(textFile(page.id, richText(title?.title) || 'Notion page', lines.join('\n')));
      return snapshot.files;
    },
    read: readText,
  };
}

function slack(config, credentials, renew) {
  const http = client(renew, 'https://slack.com/api', { headers: bearer(credentials.token) });
  return {
    async discover() {
      const snapshot = textSnapshot();
      let received = 0;
      for await (const messages of pages(async (cursor) => {
        const { data } = await http.get('/conversations.history', {
          params: { channel: config.channel_id, cursor, limit: Math.min(100, config.message_limit - received) },
        });
        if (!data.ok || !Array.isArray(data.messages)) throw new Error('Slack could not read the selected channel');
        const items = data.messages.slice(0, config.message_limit - received);
        received += items.length;
        const next = data.response_metadata?.next_cursor || undefined;
        if (data.has_more && !next && received < config.message_limit) throw new Error('Slack returned incomplete history');
        return { items, next: received < config.message_limit ? next : undefined };
      })) {
        for (const message of messages) {
          if (message.type !== 'message' || typeof message.text !== 'string' || !message.text.trim()) continue;
          if (typeof message.ts !== 'string' || !/^\d{1,13}\.\d+$/.test(message.ts)) {
            throw new Error('Slack returned a message without its timestamp');
          }
          const date = new Date(Number(message.ts) * 1000).toISOString();
          snapshot.add(textFile(message.ts, 'Slack ' + config.channel_id + ' ' + date,
            'Channel: ' + config.channel_id + '\nPosted: ' + date + '\n\n' + message.text));
        }
      }
      return snapshot.files;
    },
    read: readText,
  };
}

module.exports = { jira, confluence, notion, slack };
