const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const axios = require('axios');
const { signAccessToken } = require('../src/utils/jwt');

jest.mock('axios');
jest.mock('../src/utils/audit');

const mockDb = {
  aiConversation: {
    create: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
    findFirst: jest.fn().mockResolvedValue({ id: 'conversation-1' }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  user: { findUnique: jest.fn() },
  department: { findFirst: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  document: {
    create: jest.fn(), update: jest.fn(), findFirst: jest.fn(),
    deleteMany: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(),
  },
  documentIngestJob: { findFirst: jest.fn(), updateMany: jest.fn() },
  documentIndexCleanup: { findFirst: jest.fn() },
  documentIndexOperation: {
    findUnique: jest.fn(), upsert: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }), deleteMany: jest.fn(),
  },
  documentVersion: { create: jest.fn() },
  connectorFile: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
  $queryRaw: jest.fn(),
  aiRequestProgress: { deleteMany: jest.fn(), create: jest.fn() },
  aiAnswerHistory: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  $transaction: jest.fn((read) => read(mockDb)),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));

let app;
let nextDocumentIngestion;
let directory;
let previousStorage;
let previousJwtSecret;
beforeAll(async () => {
  previousStorage = process.env.UPLOAD_STORAGE_DIR;
  previousJwtSecret = process.env.JWT_SECRET;
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-scanned-pdf-'));
  process.env.UPLOAD_STORAGE_DIR = directory;
  process.env.JWT_SECRET = 'scanned-deletion-test-jwt-secret-32-characters';
  app = require('../src/app');
  ({ nextDocumentIngestion } = require('../src/controllers/ai.controller'));
});

afterAll(async () => {
  if (previousStorage === undefined) delete process.env.UPLOAD_STORAGE_DIR;
  else process.env.UPLOAD_STORAGE_DIR = previousStorage;
  if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousJwtSecret;
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

function imageOnlyPdf() {
  const image = 'q 50 0 0 50 10 10 cm BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID 00> EI Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources <<>> /Contents 4 0 R >>',
    '<< /Length ' + image.length + ' >>\nstream\n' + image + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = pdf.length;
  pdf += 'xref\n0 5\n0000000000 65535 f \n';
  pdf += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(pdf + 'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

test('deleting an indexed scan leaves search working with the remaining evidence', async () => {
  const remainingId = 'remaining-text-document';
  const documents = new Map([[
    remainingId,
    { id: remainingId, filename: 'guide.pdf', access_version: 1 },
  ]]);
  const collections = new Map([
    ['ekip_documents_hybrid', new Set()],
    ['ekip_documents', new Set()],
    ['ekip_visual_documents', new Set()],
    ['ekip_visual_documents_maxsim', new Set()],
  ]);
  let scanId;
  mockDb.user.findUnique.mockResolvedValue({
    id: 'user-1', role_id: 'role-owner', active: true, email: 'owner@test.example',
    department_id: 'department-1', role: { scope: 'organization', permissions: [] },
    department: {
      workspace_id: 'workspace-1',
      workspace: { org_id: 'org-1', organization: { owner_user_id: 'user-1' } },
    },
  });
  mockDb.department.findFirst.mockResolvedValue({ id: 'department-1' });
  mockDb.organizationRole.findMany.mockResolvedValue([{ id: 'role-owner' }]);
  mockDb.document.create.mockImplementation(async ({ data }) => {
    scanId = data.id;
    documents.set(scanId, { ...data, index_cleanups: [] });
    return data;
  });
  const updateDocument = async ({ where, data }) => {
    const updated = { ...documents.get(where.id), ...data };
    documents.set(where.id, updated);
    return updated;
  };
  mockDb.document.update.mockImplementation(updateDocument);
  mockDb.document.updateMany.mockImplementation(async (args) => {
    await updateDocument(args);
    return { count: 1 };
  });
  mockDb.document.findUnique.mockImplementation(async ({ where }) => ({
    ...documents.get(where.id),
    department: { workspace_id: 'workspace-1', workspace: { org_id: 'org-1' } },
    allowed_roles: [{ role_id: 'role-owner' }],
  }));
  mockDb.documentIngestJob.findFirst.mockImplementation(async () => ({ document_id: scanId, attempts: 0 }));
  mockDb.documentIngestJob.updateMany.mockResolvedValue({ count: 1 });
  mockDb.document.findFirst.mockImplementation(async ({ where }) => documents.get(where.id));
  mockDb.document.findMany.mockImplementation(async ({ where }) =>
    (where.id?.in || []).filter((id) => documents.has(id)).map((id) => ({
      id,
      access_version: documents.get(id).access_version || 1,
    }))
  );
  mockDb.document.deleteMany.mockImplementation(async ({ where }) => ({
    count: Number(documents.delete(where.id)),
  }));
  mockDb.documentIndexOperation.upsert.mockImplementation(async ({ create }) => {
    mockDb.documentIndexOperation.findUnique.mockResolvedValue(create);
  });
  mockDb.aiAnswerHistory.create.mockResolvedValue({ id: 'answer-1' });
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  axios.post.mockImplementation(async (url, body) => {
    if (url.endsWith('/ingest')) {
      markIngestStarted();
      await resumeIngest;
      await fs.mkdir(path.join(directory, 'visual'));
      await fs.writeFile(path.join(directory, 'visual', scanId + '_page1.jpg'), 'mock rendered page');
      return { data: { status: 'Indexed', chunk_count: 0 } };
    }
    if (url.endsWith('/index/refresh-latest')) return { data: { ok: true } };
    if (url.endsWith('/ask')) {
      const indexed = [...collections.get('ekip_visual_documents'), ...collections.get('ekip_visual_documents_maxsim')];
      const id = indexed[0] || remainingId;
      return { data: {
        answer: 'The guide contains the approved process.',
        sources: [{ id, document_id: id, filename: id === scanId ? 'scan.pdf' : 'guide.pdf', page: 1 }],
        has_answer: true,
        context_document_versions: { [id]: 1 },
      } };
    }
    const [, collection, operation] = url.match(/collections\/([^/]+)\/points\/(scroll|delete|payload)/);
    const points = collections.get(collection);
    const docId = body.filter.must.find(({ key }) => key === 'document_id').match.value;
    if (operation === 'scroll') return { data: { result: { points: points.has(docId) ? [{ id: docId }] : [] } } };
    if (operation === 'payload') {
      if (collection.startsWith('ekip_visual_documents')) points.add(docId);
      return { data: { status: 'ok' } };
    }
    points.delete(docId);
    return { data: { status: 'ok', result: { status: 'completed' } } };
  });

  const authorization = 'Bearer ' + signAccessToken({ user_id: 'user-1' });
  let releaseIngest;
  let markIngestStarted;
  const resumeIngest = new Promise((resolve) => { releaseIngest = resolve; });
  const ingestStarted = new Promise((resolve) => { markIngestStarted = resolve; });
  const ask = (request_id) => request(app).post('/ai/ask').set('Authorization', authorization)
    .send({ query: 'What is the approved process?', request_id });
  const upload = await request(app).post('/ai/ingest').set('Authorization', authorization)
    .field('department_id', 'department-1').attach('file', imageOnlyPdf(), 'scan.pdf').expect(202);
  expect(upload.body.document_id).toBe(scanId);
  expect(documents.get(scanId)).toMatchObject({ status: 'Processing', ingestion_job: { create: {} } });
  expect(axios.post).not.toHaveBeenCalled();
  const worker = nextDocumentIngestion();
  try {
    await Promise.race([ingestStarted, worker]);
    const during = await ask('during-ingest').expect(200);
    expect(during.body.sources[0].document_id).toBe(remainingId);
  } finally {
    releaseIngest();
    await worker;
  }
  const before = await ask('before-delete').expect(200);
  expect(before.body.sources[0].document_id).toBe(scanId);

  await request(app).delete('/ai/documents/' + scanId).set('Authorization', authorization).expect(200);
  const after = await ask('after-delete').expect(200);
  expect(after.body).toMatchObject({
    has_answer: true,
    sources: [{ document_id: remainingId }],
  });
  expect(documents.has(scanId)).toBe(false);
  expect([...collections.values()].every((collection) => !collection.has(scanId))).toBe(true);
  expect(await fs.readdir(path.join(directory, 'visual'))).toEqual([]);
});
