const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const axios = require('axios');
const request = require('supertest');
const { signAccessToken } = require('../src/utils/jwt');

jest.mock('axios');
jest.mock('../src/utils/audit');
jest.mock('@prisma/client', () => {
  const actual = jest.requireActual('@prisma/client');
  const client = new actual.PrismaClient({ datasourceUrl: process.env.EKIP_DOCUMENT_CONTEXT_TEST_DSN });
  return { ...actual, PrismaClient: jest.fn(() => client) };
});

const integration = process.env.EKIP_DOCUMENT_CONTEXT_TEST_DSN ? describe : describe.skip;

integration('document authorization against PostgreSQL', () => {
  let db;
  let app;
  let fixture;
  let uploadDir;
  let nextDocumentIngestion;
  const serviceKey = 'ingestion-worker-integration-test-service-key';

  beforeAll(async () => {
    process.env.JWT_SECRET = 'document-context-integration-test-signing-key';
    process.env.AI_SERVICE_API_KEY = serviceKey;
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-worker-postgres-'));
    process.env.UPLOAD_STORAGE_DIR = uploadDir;
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient();
    app = require('../src/app');
    ({ nextDocumentIngestion } = require('../src/controllers/ai.controller'));
    fixture = await db.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: 'Permission test' } });
      const workspace = await tx.workspace.create({ data: { org_id: org.id, name: 'Permission test' } });
      const department = await tx.department.create({ data: { workspace_id: workspace.id, name: 'Operations' } });
      const ownerRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Owner', is_owner: true },
      });
      const readerRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Reader', permissions: ['documents:search'] },
      });
      const otherRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Other', permissions: ['documents:search'] },
      });
      const owner = await tx.user.create({ data: {
        email: `${randomUUID()}@example.test`, password_hash: 'fixture', role_id: ownerRole.id, department_id: department.id,
      } });
      const reader = await tx.user.create({ data: {
        email: `${randomUUID()}@example.test`, password_hash: 'fixture', role_id: readerRole.id, department_id: department.id,
      } });
      await tx.organization.update({ where: { id: org.id }, data: { owner_user_id: owner.id } });
      const docs = {};
      for (const name of ['stable', 'stale', 'revoked', 'changed', 'release-changed']) {
        docs[name] = await tx.document.create({ data: {
          department_id: department.id, filename: `${name}.pdf`, file_type: 'pdf', uploaded_by: owner.id,
          allowed_roles: { create: { role_id: name === 'stale' ? otherRole.id : readerRole.id } },
        } });
      }
      return { org, workspace, department, owner, reader, readerRole, otherRole, docs };
    });
  });

  beforeEach(() => {
    axios.get.mockReset().mockResolvedValue({ data: { status: 'ok' } });
    axios.post.mockReset().mockResolvedValue({ data: { status: 'ok' } });
  });

  afterAll(async () => {
    try {
      if (fixture) {
        const { org, workspace, department, reader, owner, docs } = fixture;
        await db.$transaction([
          db.aiAnswerHistory.deleteMany({ where: { user_id: reader.id } }),
          db.aiRequestProgress.deleteMany({ where: { user_id: reader.id } }),
          db.document.deleteMany({ where: { id: { in: Object.values(docs).map(({ id }) => id) } } }),
          db.organization.update({ where: { id: org.id }, data: { owner_user_id: null } }),
          db.user.deleteMany({ where: { id: { in: [owner.id, reader.id] } } }),
          db.department.delete({ where: { id: department.id } }),
          db.workspace.delete({ where: { id: workspace.id } }),
          db.organization.delete({ where: { id: org.id } }),
        ]);
      }
    } finally {
      if (db) await db.$disconnect();
      if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true });
    }
  });

  function bearer(user) {
    return `Bearer ${signAccessToken({ user_id: user.id })}`;
  }

  function authorize(...documentIds) {
    return request(app).post('/ai/authorize-context').set('Authorization', bearer(fixture.reader))
      .send({ document_ids: documentIds });
  }

  async function setRoles(doc, roles) {
    await request(app).patch(`/ai/documents/${doc.id}/access`).set('Authorization', bearer(fixture.owner))
      .send({ allowed_role_ids: roles }).expect(200);
  }

  function ask(requestId) {
    return request(app).post('/ai/ask').set('Authorization', bearer(fixture.reader))
      .send({ request_id: requestId, query: 'What is the policy?' });
  }

  function aiAnswer(doc, versions) {
    return { data: {
      answer: 'Synthetic answer', has_answer: true, model: 'fixture',
      sources: [{ id: 'chunk', document_id: doc.id, filename: doc.filename, page: 1 }],
      context_document_versions: versions,
    } };
  }

  test('returns versions only for live grants and updates them when access changes', async () => {
    const { stable, stale, revoked, changed } = fixture.docs;
    await authorize(stable.id, stale.id, revoked.id, changed.id).expect(200, {
      documents: { [stable.id]: 1, [revoked.id]: 1, [changed.id]: 1 },
    });
    await setRoles(revoked, [fixture.otherRole.id]);
    await setRoles(changed, [fixture.readerRole.id, fixture.otherRole.id]);
    await authorize(stable.id, stale.id, revoked.id, changed.id).expect(200, {
      documents: { [stable.id]: 1, [changed.id]: 2 },
    });
  });

  test('blocks release when an uncited context document changes during generation', async () => {
    const { stable, 'release-changed': changed } = fixture.docs;
    const requestId = randomUUID();
    axios.post.mockImplementation(async (url) => {
      if (!url.endsWith('/ask')) return { data: { status: 'ok' } };
      const initial = await authorize(stable.id, changed.id).expect(200);
      await setRoles(changed, [fixture.readerRole.id, fixture.otherRole.id]);
      return aiAnswer(stable, initial.body.documents);
    });

    const result = await ask(requestId).expect(409);
    expect(result.body).not.toHaveProperty('answer');
    expect(await db.aiAnswerHistory.findUnique({ where: { request_id: requestId } })).toBeNull();
  });

  test('blocks release when the caller loses their role during generation', async () => {
    const { stable } = fixture.docs;
    const requestId = randomUUID();
    axios.post.mockImplementationOnce(async () => {
      const initial = await authorize(stable.id).expect(200, { documents: { [stable.id]: 1 } });
      await db.user.update({ where: { id: fixture.reader.id }, data: { role_id: fixture.otherRole.id } });
      return aiAnswer(stable, initial.body.documents);
    });

    try {
      const result = await ask(requestId).expect(409);
      expect(result.body).not.toHaveProperty('answer');
      expect(await db.aiAnswerHistory.findUnique({ where: { request_id: requestId } })).toBeNull();
    } finally {
      await db.user.update({ where: { id: fixture.reader.id }, data: { role_id: fixture.readerRole.id } });
    }
  });

  test('persists upload progress, retries and lease takeover across worker polls', async () => {
    const { owner, department } = fixture;
    const upload = await request(app).post('/ai/ingest').set('Authorization', bearer(owner))
      .field('department_id', department.id).attach('file', Buffer.from('synthetic content'), 'worker.txt')
      .expect(202);
    const id = upload.body.document_id;
    const where = { document_id: id };
    fixture.docs.upload = { id };
    expect(axios.post).not.toHaveBeenCalled();
    expect(await db.documentIngestJob.findUnique({ where })).toMatchObject({ status: 'Queued', attempts: 0 });

    const expired = randomUUID();
    await db.documentIngestJob.update({ where, data: {
      status: 'Running', attempts: 1, lease_id: expired, lease_expires_at: new Date(0),
    } });
    const publish = jest.fn();
    const post = (attempt) => request(app).post(`/ai/ingestion-jobs/${id}/progress`)
      .set('x-ekip-service-key', serviceKey).send({ stage: 'Parsing document pages', progress: 20, attempt });
    let liveAttempt;
    axios.post.mockImplementation(async (url, form) => {
      if (!url.endsWith('/ingest')) {
        if (url.includes('/points/payload')) publish(form);
        return { data: { status: 'ok' } };
      }
      const multipart = form.getBuffer().toString();
      liveAttempt = multipart.match(/name="index_version"\r\n\r\n([^\r]+)/)[1];
      expect(multipart).not.toContain('name="token"');
      expect(await nextDocumentIngestion()).toBe(false);
      await post(expired).expect(409);
      await post(liveAttempt).expect(200);
      expect(await db.document.findUnique({ where: { id } })).toMatchObject({ progress: 20 });
      const job = await db.documentIngestJob.findUnique({ where });
      if (job.attempts === 2) throw Object.assign(new Error('Transient AI failure'), { response: { status: 503 } });
      return { data: { status: 'Indexed', chunk_count: 2 } };
    });

    expect(await nextDocumentIngestion()).toBe(true);
    expect(await db.documentIngestJob.findUnique({ where })).toMatchObject({ status: 'Retrying', attempts: 2 });
    expect(await db.document.findUnique({ where: { id } })).toMatchObject({
      status: 'Processing', stage: expect.stringContaining('Retry scheduled'), index_version: null,
    });
    expect(publish).not.toHaveBeenCalled();
    expect(await nextDocumentIngestion()).toBe(false);
    await db.documentIngestJob.update({ where, data: { available_at: new Date(0) } });
    const claimed = await Promise.all([nextDocumentIngestion(), nextDocumentIngestion()]);
    expect(claimed.sort()).toEqual([false, true]);
    expect(await db.documentIngestJob.findUnique({ where })).toMatchObject({ status: 'Complete', attempts: 3 });
    expect(await db.document.findUnique({ where: { id } })).toMatchObject({
      status: 'Indexed', progress: 100, chunk_count: 2, index_version: liveAttempt,
    });
    await post(liveAttempt).expect(409);
    expect(publish).toHaveBeenCalledTimes(3);
  });
});
