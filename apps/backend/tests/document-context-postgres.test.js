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
          versions: { create: { number: 1 } },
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

  test('deduplicates scoped uploads and switches the original only after a complete replacement', async () => {
    const { owner, department, reader, readerRole } = fixture;
    const upload = (text, role = owner.role_id) => request(app).post('/ai/ingest')
      .set('Authorization', bearer(owner)).field('department_id', department.id)
      .field('allowed_role_ids', JSON.stringify([role])).attach('file', Buffer.from(text), 'replacement.txt');
    const indexScope = (user = owner) => request(app).get('/ai/index-scope')
      .set('Authorization', bearer(user)).set('x-ekip-service-key', serviceKey).expect(200);

    const initial = await Promise.all([upload('original').expect(202), upload('original').expect(202)]);
    const id = initial[0].body.document_id;
    fixture.docs.replacement = { id };
    expect(initial.map(({ body }) => body.document_id)).toEqual([id, id]);
    expect(initial.map(({ body }) => body.disposition).sort()).toEqual(['already_queued', 'queued']);
    const where = { id };
    const jobWhere = { document_id: id };
    const staged = new Map();
    let original;
    let rejectReplacement = false;
    let blockCleanup = false;
    axios.post.mockImplementation(async (url, body) => {
      if (url.endsWith('/ingest')) {
        const multipart = body.getBuffer().toString();
        const version = multipart.match(/name="index_version"\r\n\r\n([^\r]+)/)[1];
        staged.set(version, 'pending');
        if (rejectReplacement) throw Object.assign(new Error('Invalid content'), { response: { status: 422 } });
        return { data: { status: 'Indexed', chunk_count: 1 } };
      }
      const version = body.filter?.must.find(({ key }) => key === 'index_version')?.match.value;
      if (url.includes('/points/payload')) {
        if (original) {
          expect(await db.document.findUnique({ where })).toMatchObject({
            index_version: original.index_version, storage_key: original.storage_key,
          });
        }
        staged.set(version, 'ready');
      }
      if (url.includes('/points/delete')) {
        if (blockCleanup && version === original.index_version) throw new Error('Qdrant cleanup unavailable');
        staged.delete(version);
      }
      return { data: { status: 'ok' } };
    });
    await nextDocumentIngestion();
    original = await db.document.findUnique({ where });
    expect(original.status).toBe('Indexed');
    expect(original.content_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await fs.readFile(path.join(uploadDir, original.storage_key), 'utf8')).toBe('original');

    const calls = axios.post.mock.calls.length;
    await upload('original').expect(200).expect(({ body }) => {
      expect(body).toMatchObject({ disposition: 'unchanged', document_id: id });
    });
    expect(await nextDocumentIngestion()).toBe(false);
    expect(axios.post.mock.calls).toHaveLength(calls);

    await upload('replacement').expect(202).expect(({ body }) => {
      expect(body).toMatchObject({ disposition: 'replacement_queued', document_id: id });
    });
    await upload('competing content').expect(409);
    rejectReplacement = true;
    await nextDocumentIngestion();
    expect(await db.documentIngestJob.findUnique({ where: jobWhere })).toMatchObject({ status: 'Failed' });
    expect(await db.document.findUnique({ where })).toMatchObject({
      status: 'Indexed', index_version: original.index_version, storage_key: original.storage_key,
      content_sha256: original.content_sha256, access_version: original.access_version,
    });
    expect([...staged.entries()]).toEqual([[original.index_version, 'ready']]);

    rejectReplacement = false;
    const retried = await Promise.all([upload('replacement').expect(202), upload('replacement').expect(202)]);
    expect(retried.map(({ body }) => body.disposition).sort()).toEqual(['already_queued', 'replacement_queued']);
    blockCleanup = true;
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await nextDocumentIngestion();
    } finally {
      log.mockRestore();
    }
    const active = await db.document.findUnique({ where });
    expect(active.index_version).not.toBe(original.index_version);
    expect(active.content_sha256).not.toBe(original.content_sha256);
    expect(active.access_version).toBe(original.access_version + 1);
    expect(active.version_number).toBe(2);
    const history = await request(app).get(`/ai/documents/${id}/versions`)
      .set('Authorization', bearer(owner)).expect(200);
    expect(history.body.versions.map(({ number }) => number)).toEqual([2, 1]);
    await request(app).get(`/ai/documents/${id}/preview?version=1`)
      .set('Authorization', bearer(owner)).expect(404, { error: 'This version is unavailable for preview.' });
    await request(app).get(`/ai/documents/${id}/page-image/1?version=1`)
      .set('Authorization', bearer(owner)).expect(404, { error: 'This version is unavailable for preview.' });
    expect(await fs.readFile(path.join(uploadDir, active.storage_key), 'utf8')).toBe('replacement');
    expect([...staged.keys()]).toEqual([original.index_version, active.index_version]);
    const scope = (await indexScope()).body;
    expect(scope.revisions[id]).toBe(active.access_version);
    expect(scope.exclude).toContainEqual({
      must: [{ key: 'document_id', match: { any: expect.arrayContaining([id]) } }],
      must_not: [{ key: 'index_version', match: { any: expect.arrayContaining([active.index_version]) } }],
    });
    expect((await indexScope(reader)).body.revisions).not.toHaveProperty(id);
    await request(app).get('/ai/index-scope').set('Authorization', bearer(owner)).expect(401);

    blockCleanup = false;
    const retirement = await db.documentIndexCleanup.findFirst({ where: jobWhere });
    expect(retirement).toMatchObject({ index_version: original.index_version, storage_key: original.storage_key });
    await db.documentIndexCleanup.update({ where: { id: retirement.id }, data: { available_at: new Date(0) } });
    await nextDocumentIngestion();
    expect([...staged.entries()]).toEqual([[active.index_version, 'ready']]);
    await expect(fs.access(path.join(uploadDir, original.storage_key))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await db.documentIndexCleanup.count({ where: jobWhere })).toBe(0);

    const otherScope = await upload('replacement', readerRole.id).expect(202);
    fixture.docs.otherUpload = { id: otherScope.body.document_id };
    expect(otherScope.body.document_id).not.toBe(id);
  });

  test('links exact editions and hides supersession when its target is unauthorized', async () => {
    const { stable, changed, stale } = fixture.docs;
    const { owner, reader } = fixture;
    const set = (source, target) => request(app).patch(`/ai/documents/${source.id}/supersedes`)
      .set('Authorization', bearer(owner)).send({ supersedes_document_id: target?.id ?? null });
    const get = (user) => request(app).get(`/ai/documents/${stable.id}/versions`)
      .set('Authorization', bearer(user)).expect(200);
    const scope = (user) => request(app).get('/ai/index-scope')
      .set('Authorization', bearer(user)).set('x-ekip-service-key', serviceKey).expect(200);

    await set(stable, changed).expect(200);
    await set(changed, stable).expect(409);
    expect((await get(reader)).body.versions[0].supersedes).toMatchObject({
      document_id: changed.id, number: 1, filename: changed.filename,
    });
    expect((await scope(reader)).body.supersession[stable.id]).toBe(changed.id);
    await db.document.update({
      where: { id: changed.id },
      data: { version_number: 2, access_version: { increment: 1 }, versions: { create: { number: 2 } } },
    });
    expect((await scope(reader)).body.supersession).not.toHaveProperty(stable.id);
    expect((await get(reader)).body.versions[0].supersedes.number).toBe(1);

    await set(stable, stale).expect(200);
    expect((await get(reader)).body.versions[0].supersedes).toBeNull();
    expect((await scope(reader)).body.supersession).not.toHaveProperty(stable.id);
    expect((await get(owner)).body.versions[0].supersedes.document_id).toBe(stale.id);
    await set(stable, null).expect(200);
    expect((await get(owner)).body.versions[0].supersedes).toBeNull();

    const active = await db.document.findUnique({ where: { id: stable.id } });
    axios.post.mockResolvedValueOnce(aiAnswer(stable, { [stable.id]: active.access_version }));
    expect((await ask(randomUUID()).expect(200)).body.sources[0]).toMatchObject({
      document_id: stable.id, version_number: 1,
    });
  });
});
