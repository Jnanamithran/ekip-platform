const axios = require('axios');
const text = require('../src/services/remoteTextConnectors');
const binary = require('../src/services/remoteFileConnectors');
const { remoteScope, sealCredentials, openCredentials } = require('../src/services/remoteConnectorConfig');

jest.mock('axios', () => ({ create: jest.fn() }));

const renew = async () => {};
const cloudId = '11111111-1111-1111-1111-111111111111';
const account = { email: 'reader@example.test', api_token: 'demo-api-token' };
const token = { token: 'demo-token' };
const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Published policy.' }] }] };

function http(options) {
  const instance = { get: jest.fn(), post: jest.fn(), interceptors: { request: { use: jest.fn() } }, ...options };
  axios.create.mockReturnValueOnce(instance);
  return instance;
}

beforeEach(() => axios.create.mockReset());

test('Jira requests the selected project and follows nextPageToken', async () => {
  const issue = { id: '10001', key: 'OPS-1', fields: { summary: 'Policy', description: adf } };
  const wire = http({ post: jest.fn()
    .mockResolvedValueOnce({ data: { issues: [issue], nextPageToken: 'more', isLast: false } })
    .mockResolvedValueOnce({ data: { issues: [], isLast: true } }) });
  const adapter = text.jira({ cloud_id: cloudId, project_key: 'OPS' }, account, renew);
  const [document] = await adapter.discover();
  expect(await adapter.read(document)).toEqual(expect.any(Buffer));
  expect(document.buffer.toString()).toContain('Published policy.');
  expect(wire.post).toHaveBeenNthCalledWith(2, '/rest/api/3/search/jql', expect.objectContaining({
    jql: 'project = "OPS" ORDER BY key ASC', nextPageToken: 'more',
  }));
});

test('Confluence imports page bodies only from the selected space endpoint', async () => {
  const wire = http({ get: jest.fn()
    .mockResolvedValueOnce({
      data: { results: [{ id: '12', title: 'Page', body: { atlas_doc_format: { value: JSON.stringify(adf) } } }],
        _links: { next: '/wiki/api/v2/spaces/51/pages?cursor=more' } }, headers: {},
    })
    .mockResolvedValueOnce({ data: { results: [] }, headers: {} }) });
  const [document] = await text.confluence({ cloud_id: cloudId, space_id: '51' }, account, renew).discover();
  expect(document.buffer.toString()).toContain('Published policy.');
  expect(wire.get).toHaveBeenNthCalledWith(2, '/wiki/api/v2/spaces/51/pages', expect.objectContaining({
    params: expect.objectContaining({ cursor: 'more', 'body-format': 'atlas_doc_format' }),
  }));
});

test('Notion recurses into approved page blocks and publishes child pages', async () => {
  const child = '22222222-2222-2222-2222-222222222222';
  http({ get: jest.fn()
    .mockResolvedValueOnce({ data: { object: 'page', id: cloudId } })
    .mockResolvedValueOnce({ data: { results: [{ id: child, type: 'child_page', child_page: { title: 'Child' } }] } })
    .mockResolvedValueOnce({ data: { results: [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Child text' }] } }] } }) });
  const result = await text.notion({ page_id: cloudId }, token, renew).discover();
  expect(result.map(({ id }) => id)).toEqual([child, cloudId]);
  expect(result[0].buffer.toString()).toContain('Child text');
});

test('Slack reads the selected channel and fails closed if the listing is incomplete', async () => {
  const wire = http({ get: jest.fn()
    .mockResolvedValueOnce({ data: { ok: true, messages: [{ type: 'message', ts: '1760000000.001', text: 'Status green' }] } })
    .mockResolvedValueOnce({ data: { ok: true, has_more: true, messages: [] } }) });
  const adapter = text.slack({ channel_id: 'C123', message_limit: 15 }, token, renew);
  expect((await adapter.discover())[0].buffer.toString()).toContain('Status green');
  expect(wire.get).toHaveBeenCalledWith('/conversations.history', expect.objectContaining({
    params: expect.objectContaining({ channel: 'C123', limit: 15 }),
  }));
  await expect(adapter.discover()).rejects.toThrow('incomplete history');
});

test('SharePoint keeps its Graph credential off the download request and checks the version', async () => {
  const downloadURL = 'https://tenant.sharepoint.com/file?ticket=demo';
  const config = { tenant_id: cloudId, client_id: cloudId, drive_id: 'b!A', folder_id: 'root',
    download_host: 'tenant.sharepoint.com' };
  http({ post: jest.fn().mockResolvedValue({ data: { access_token: 'graph-demo' } }) });
  const graph = http({ get: jest.fn()
    .mockResolvedValueOnce({ data: { id: 'root1', folder: {} } })
    .mockResolvedValueOnce({ data: { value: [{ id: 'file1', name: 'Doc.pdf', size: 3, eTag: 'rev', file: {} }] } })
    .mockResolvedValueOnce({ headers: { location: downloadURL } })
    .mockResolvedValueOnce({ data: { size: 3, eTag: 'rev' } })
    .mockResolvedValueOnce({ headers: { location: 'https://example.test/file' } }) });
  const download = http({ get: jest.fn().mockResolvedValue({ data: Buffer.from('PDF') }) });
  const adapter = await binary.sharepoint(config, { client_secret: 'demo-secret' }, renew, () => true);
  const [file] = await adapter.discover();
  expect(await adapter.read(file)).toEqual(Buffer.from('PDF'));
  expect(axios.create.mock.calls[1][0].headers.Authorization).toBe('Bearer graph-demo');
  expect(axios.create.mock.calls[2][0]).not.toHaveProperty('headers.Authorization');
  expect(graph.get).toHaveBeenCalledWith('/v1.0/drives/b!A/items/file1/content', expect.any(Object));
  expect(download.get).toHaveBeenCalledWith(downloadURL);
  await expect(adapter.read(file)).rejects.toThrow('outside the configured tenant');
  expect(download.get).toHaveBeenCalledTimes(1);
});

test('Dropbox refreshes its token, pages through the folder, and verifies downloaded revisions', async () => {
  const auth = http({ post: jest.fn().mockResolvedValue({ data: { access_token: 'dropbox-demo' } }) });
  const file = { '.tag': 'file', id: 'id:one', name: 'File.txt', size: 3, rev: 'rev' };
  const list = http({ post: jest.fn()
    .mockResolvedValueOnce({ data: { entries: [], has_more: true, cursor: 'next' } })
    .mockResolvedValueOnce({ data: { entries: [file], has_more: false } }) });
  http({ post: jest.fn().mockResolvedValue({
    data: Buffer.from('abc'), headers: { 'dropbox-api-result': JSON.stringify(file) },
  }) });
  const adapter = await binary.dropbox({ folder_path: '/Published' }, {
    app_key: 'demo-key', app_secret: 'demo-secret', refresh_token: 'demo-refresh',
  }, renew, () => true);
  expect(auth.post.mock.calls[0][1].get('grant_type')).toBe('refresh_token');
  const [record] = await adapter.discover();
  expect(list.post).toHaveBeenCalledWith('/files/list_folder/continue', { cursor: 'next' });
  expect(await adapter.read(record)).toEqual(Buffer.from('abc'));
});

test('connector credentials are sealed to the provider and workspace', () => {
  const previous = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = 'bb'.repeat(32);
  try {
    const source = { org_id: 'org', workspace_id: 'workspace', kind: 'jira' };
    const credential = sealCredentials('jira', source, account);
    expect(credential).not.toContain(account.api_token);
    expect(openCredentials({ ...source, configuration: { credential } })).toEqual(account);
    expect(() => openCredentials({ ...source, workspace_id: 'other', configuration: { credential } }))
      .toThrow('scope is invalid');
    expect(remoteScope('jira', { cloud_id: cloudId, project_key: 'OPS" OR project="FIN' })).toBeNull();
  } finally {
    if (previous === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = previous;
  }
});
