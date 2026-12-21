jest.mock('../src/utils/audit');
jest.mock('axios');
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({
    document: { findMany: jest.fn() },
    documentIndexOperation: { findMany: jest.fn().mockResolvedValue([]) },
  })),
}));

const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { listDocuments } = require('../src/controllers/ai.controller');

const { document: { findMany }, documentIndexOperation } = PrismaClient.mock.results.at(-1).value;
const user = { is_owner: true, org_id: 'org', workspace_id: 'workspace' };
const saved = Array.from({ length: 205 }, (_, index) => ({
  id: String(205 - index).padStart(3, '0'),
  created_at: new Date(index < 150 ? '2026-01-02' : '2026-01-01'),
  allowed_roles: [],
}));

async function page(query = {}) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await listDocuments({ user, query }, res);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, ...res.json.mock.calls[0][0] };
}

beforeEach(() => {
  jest.clearAllMocks();
  findMany.mockImplementation(async ({ where, orderBy, take }) => {
    if (!orderBy) {
      return saved.filter(({ id }) => where.id.in.includes(id));
    }
    expect(where.department).toEqual({ workspace: { id: 'workspace', org_id: 'org' } });
    expect(orderBy).toEqual([{ created_at: 'desc' }, { id: 'desc' }]);
    expect(where.source_acl_source_id).toBeNull();
    const boundary = where.AND?.[0]?.OR;
    return saved.filter(({ id, created_at }) => !boundary ||
      created_at < boundary[0].created_at.lt ||
      (+created_at === +boundary[1].created_at && id < boundary[1].id.lt)
    ).slice(0, take);
  });
  axios.post.mockResolvedValue({
    data: { result: { points: [{ payload: { document_id: '205' } }, { payload: { document_id: 'legacy' } }] } },
  });
});

it('pages through over 100 authorized documents with tied timestamps and omits duplicate index entries', async () => {
  const first = await page();
  const second = await page({ cursor: first.nextCursor, limit: '100' });
  const third = await page({ cursor: second.nextCursor, limit: '5' });
  const fourth = await page({ cursor: third.nextCursor, limit: '1' });

  expect([first, second, third, fourth].map((result) => result.documents.length)).toEqual([100, 100, 5, 1]);
  expect([first, second, third, fourth].flatMap((result) => result.documents.map(({ id }) => id)))
    .toEqual([...saved.map(({ id }) => id), 'legacy']);
  expect(fourth.nextCursor).toBeNull();
});

it('continues from a deleted cursor row and through index-only pages', async () => {
  const first = await page({ limit: '1' });
  const removed = saved.shift();
  try {
    const second = await page({ limit: '1', cursor: first.nextCursor });
    expect(second.documents.map(({ id }) => id)).toEqual(['204']);
  } finally {
    saved.unshift(removed);
  }

  axios.post.mockResolvedValue({
    data: { result: { points: ['z', 'a', '205', 'z'].map((id) => ({ payload: { document_id: id } })) } },
  });
  const cursor = Buffer.from(JSON.stringify([saved.at(-1).id, saved.at(-1).created_at])).toString('base64url');
  const legacyFirst = await page({ limit: '1', cursor });
  const legacySecond = await page({ limit: '1', cursor: legacyFirst.nextCursor });
  expect(legacyFirst.documents[0]).toMatchObject({ id: 'a', chunk_count: 1 });
  expect(legacySecond.documents[0]).toMatchObject({ id: 'z', chunk_count: 2 });
  expect(legacySecond.nextCursor).toBeNull();
});

it('keeps pending deletions out of the index-only fallback', async () => {
  documentIndexOperation.findMany.mockResolvedValueOnce([{ document_id: 'legacy' }]);
  const cursor = Buffer.from(JSON.stringify([saved.at(-1).id, saved.at(-1).created_at])).toString('base64url');
  expect((await page({ cursor })).documents).toEqual([]);
});

it.each([
  { limit: '0' }, { limit: '101' }, { limit: ['5', '10'] }, { cursor: 'invalid' },
  { q: ['bad', 'query'] }, { status: 'Unknown' }, { sort: 'unknown' },
])(
  'rejects invalid query %j before reading either store',
  async (query) => {
    expect((await page(query)).status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
    expect(axios.post).not.toHaveBeenCalled();
  }
);
