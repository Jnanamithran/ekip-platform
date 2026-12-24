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
  let nextDocumentIndexOperation;
  const serviceKey = 'ingestion-worker-integration-test-service-key';

  beforeAll(async () => {
    process.env.JWT_SECRET = 'document-context-integration-test-signing-key';
    process.env.AI_SERVICE_API_KEY = serviceKey;
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ekip-worker-postgres-'));
    process.env.UPLOAD_STORAGE_DIR = uploadDir;
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient();
    app = require('../src/app');
    ({ nextDocumentIngestion, nextDocumentIndexOperation } = require('../src/controllers/ai.controller'));
    fixture = await db.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: 'Permission test' } });
      const workspace = await tx.workspace.create({ data: { org_id: org.id, name: 'Permission test' } });
      const department = await tx.department.create({ data: { workspace_id: workspace.id, name: 'Operations' } });
      const ownerRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Owner', is_owner: true, position: 2 },
      });
      const readerRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Reader', permissions: ['documents:search'], position: 1 },
      });
      const otherRole = await tx.organizationRole.create({
        data: { org_id: org.id, name: 'Other', permissions: ['documents:search'], position: 0 },
      });
      const owner = await tx.user.create({ data: {
        email: `${randomUUID()}@example.test`, password_hash: 'fixture', role_id: ownerRole.id, department_id: department.id,
      } });
      const reader = await tx.user.create({ data: {
        email: `${randomUUID()}@example.test`, password_hash: 'fixture', role_id: readerRole.id, department_id: department.id,
      } });
      const retained = await tx.user.create({ data: {
        email: `${randomUUID()}@example.test`, password_hash: 'fixture', role_id: otherRole.id, department_id: department.id,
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
      return { org, workspace, department, owner, reader, retained, readerRole, otherRole, docs };
    });
  });

  beforeEach(() => {
    axios.get.mockReset().mockResolvedValue({ data: { status: 'ok' } });
    axios.post.mockReset().mockResolvedValue({ data: { status: 'ok' } });
  });

  afterAll(async () => {
    try {
      if (fixture) {
        const { org, workspace, department, reader, retained, owner, docs } = fixture;
        await db.$transaction([
          db.aiAnswerHistory.deleteMany({ where: { user_id: reader.id } }),
          db.aiRequestProgress.deleteMany({ where: { user_id: reader.id } }),
          db.documentIndexOperation.deleteMany({ where: { org_id: org.id } }),
          db.document.deleteMany({ where: { id: { in: Object.values(docs).map(({ id }) => id) } } }),
          db.organization.update({ where: { id: org.id }, data: { owner_user_id: null } }),
          db.user.deleteMany({ where: { id: { in: [owner.id, reader.id, retained.id] } } }),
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
    expect(publish).toHaveBeenCalledTimes(4);
  });

  test('deduplicates scoped uploads and switches the original only after a complete replacement', async () => {
    const { owner, department, reader, readerRole } = fixture;
    const upload = (text, role = owner.role_id, replaceDocumentId) => {
      const uploadRequest = request(app).post('/ai/ingest')
        .set('Authorization', bearer(owner)).field('department_id', department.id)
        .field('allowed_role_ids', JSON.stringify([role]));
      if (replaceDocumentId) uploadRequest.field('replace_document_id', replaceDocumentId);
      return uploadRequest.attach('file', Buffer.from(text), 'replacement.txt');
    };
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
        return { data: { status: 'ok', result: { status: 'completed' } } };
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

    await upload('replacement', readerRole.id).expect(409).expect(({ body }) => {
      expect(body).toMatchObject({
        code: 'DOCUMENT_REPLACEMENT_CONFIRMATION_REQUIRED',
        document_id: id,
      });
    });
    expect(await db.documentRoleAccess.findMany({ where: { document_id: id }, select: { role_id: true } }))
      .toEqual([{ role_id: owner.role_id }]);
    await upload('replacement', readerRole.id, id).expect(202).expect(({ body }) => {
      expect(body).toMatchObject({
        disposition: 'access_updated',
        document_id: id,
        permissions_changed: true,
      });
    });
    await db.documentIndexOperation.deleteMany({ where: { document_id: id } });
    expect(await db.documentRoleAccess.findMany({ where: { document_id: id }, select: { role_id: true } }))
      .toEqual([{ role_id: readerRole.id }]);
    expect((await indexScope(reader)).body.revisions[id]).toBe(active.access_version + 1);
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

  test('revokes and deletes before index retries, then cleans every collection and file', async () => {
    const { owner, reader, retained, readerRole, otherRole, department, org, workspace } = fixture;
    const id = randomUUID();
    const sourceKeys = [`${id}.pdf`, `${randomUUID()}.pdf`, `${randomUUID()}.pdf`];
    const indexVersion = randomUUID();
    const document = await db.document.create({ data: {
      id, department_id: department.id, filename: 'propagation.pdf', file_type: 'pdf',
      uploaded_by: owner.id, storage_key: sourceKeys[0], index_version: indexVersion,
      allowed_roles: { create: [readerRole.id, otherRole.id].map((role_id) => ({ role_id })) },
      ingestion_job: { create: { status: 'Failed', replacement_storage_key: sourceKeys[1] } },
      index_cleanups: { create: { org_id: org.id, storage_key: sourceKeys[2], index_version: randomUUID() } },
    } });
    fixture.docs.propagation = document;
    const visualDir = path.join(uploadDir, 'visual');
    await fs.mkdir(visualDir, { recursive: true });
    const assets = [
      ...sourceKeys.map((file) => path.join(uploadDir, file)),
      path.join(visualDir, `${id}_page1.jpg`),
      path.join(visualDir, `${id}_${indexVersion}_page2.jpg`),
    ];
    const unaffected = path.join(visualDir, `${randomUUID()}_page1.jpg`);
    await Promise.all([...assets, unaffected].map((file) => fs.writeFile(file, 'fixture')));

    const collections = ['ekip_documents_hybrid', 'ekip_documents', 'ekip_visual_documents', 'ekip_visual_documents_maxsim'];
    const points = new Map(collections.map((collection) => [collection, [readerRole.id, otherRole.id]]));
    let failing = 'payload';
    axios.post.mockImplementation(async (url, { filter, payload }) => {
      const [, collection, operation] = url.match(/collections\/([^/]+)\/points\/(payload|delete)/);
      expect(filter.must).toEqual([
        { key: 'document_id', match: { value: id } },
        { key: 'org_id', match: { value: org.id } },
        { key: 'workspace_id', match: { value: workspace.id } },
      ]);
      if (operation === failing && collection === collections[2]) throw new Error('Temporary Qdrant failure');
      if (operation === 'delete') {
        points.delete(collection);
        return { data: { status: 'ok', result: { status: 'completed' } } };
      }
      expect(payload.acl_revision).toBe(2);
      expect(payload.allowed_role_ids).toEqual([otherRole.id]);
      points.set(collection, payload.allowed_role_ids);
      return { data: { status: 'ok' } };
    });

    const where = { org_id: org.id, workspace_id: workspace.id, document_id: id };
    const scope = (user) => request(app).get('/ai/index-scope')
      .set('Authorization', bearer(user)).set('x-ekip-service-key', serviceKey).expect(200);
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await scope(reader)).body.revisions[id]).toBe(1);
      await request(app).patch(`/ai/documents/${id}/access`).set('Authorization', bearer(owner))
        .send({ allowed_role_ids: [otherRole.id] }).expect(202);
      expect((await scope(reader)).body.revisions).not.toHaveProperty(id);
      expect((await scope(retained)).body.revisions[id]).toBe(2);
      expect(points.get(collections[2])).toContain(readerRole.id);
      expect(await db.documentIndexOperation.findFirst({ where })).toMatchObject({ kind: 'Access' });
      await request(app).get(`/ai/documents/${id}/preview`).set('Authorization', bearer(reader)).expect(404);

      failing = 'delete';
      await db.documentIndexOperation.updateMany({ where, data: { available_at: new Date(0) } });
      await nextDocumentIndexOperation(where);
      expect([...points.values()]).toEqual(collections.map(() => [otherRole.id]));

      await request(app).delete(`/ai/documents/${id}`).set('Authorization', bearer(owner)).expect(202);
      expect(await db.document.findUnique({ where: { id } })).toBeNull();
      expect((await scope(retained)).body.revisions).not.toHaveProperty(id);
      expect(await db.documentIndexOperation.findFirst({ where })).toMatchObject({
        kind: 'Delete', storage_keys: expect.arrayContaining(sourceKeys),
      });
      expect([...points.keys()]).toEqual([collections[2]]);

      failing = null;
      await db.documentIndexOperation.updateMany({ where, data: { available_at: new Date(0) } });
      await nextDocumentIndexOperation(where);
      expect(points.size).toBe(0);
      expect(await db.documentIndexOperation.count({ where })).toBe(0);
      for (const file of assets) await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await fs.readFile(unaffected, 'utf8')).toBe('fixture');
    } finally {
      log.mockRestore();
    }
  });

  test('propagates folder revocation through inherited descendants and leaves explicit grants intact', async () => {
    const { org, owner, workspace, department, readerRole, otherRole, docs } = fixture;
    const root = await db.documentFolder.create({ data: {
      workspace_id: workspace.id, department_id: department.id, name: 'root', relative_path: 'root',
      allowed_roles: { create: [readerRole.id, otherRole.id].map((role_id) => ({ role_id })) },
    } });
    const children = [];
    for (const [name, inherited] of [['shared', true], ['explicit', false]]) {
      const folder = await db.documentFolder.create({ data: {
        workspace_id: workspace.id, department_id: department.id, parent_folder_id: root.id,
        name, relative_path: `root/${name}`, permissions_inherited: inherited,
        allowed_roles: { create: [readerRole.id, otherRole.id].map((role_id) => ({ role_id })) },
      } });
      const row = await db.document.create({ data: {
        department_id: department.id, folder_id: folder.id, inherits_folder_permissions: true,
        filename: `${name}.txt`, file_type: 'txt', uploaded_by: owner.id,
        allowed_roles: { create: [readerRole.id, otherRole.id].map((role_id) => ({ role_id })) },
      } });
      children.push(row.id);
      docs[name] = row;
    }
    const override = await db.document.create({ data: {
      department_id: department.id, folder_id: root.id, inherits_folder_permissions: false,
      filename: 'override.txt', file_type: 'txt', uploaded_by: owner.id,
      allowed_roles: { create: [{ role_id: readerRole.id }] },
    } });
    docs.override = override;

    await request(app).patch(`/ai/folders/${root.id}/access`).set('Authorization', bearer(owner))
      .send({ allowed_role_ids: [otherRole.id] }).expect(202);
    const [inherited, explicit] = children;
    await authorize(inherited, explicit, override.id).expect(200, { documents: { [explicit]: 1, [override.id]: 1 } });
    expect(await db.documentIndexOperation.findMany({ where: { org_id: org.id } }))
      .toMatchObject([{ document_id: inherited, kind: 'Access' }]);
    await nextDocumentIndexOperation({ org_id: org.id, workspace_id: workspace.id, document_id: inherited });
    expect(axios.post.mock.calls.map(([, { payload }]) => payload.allowed_role_ids))
      .toEqual(Array.from({ length: 4 }, () => [otherRole.id]));
  });

  test('searches and sorts across pages, then deletes an authorized folder tree with index cleanup', async () => {
    const { org, owner, reader, workspace, department, readerRole, otherRole, docs } = fixture;
    const folderData = {
      workspace_id: workspace.id, department_id: department.id,
      allowed_roles: { create: { role_id: readerRole.id } },
    };
    const root = await db.documentFolder.create({
      data: { ...folderData, name: 'Drop archive', relative_path: 'Drop archive' },
    });
    const nested = await db.documentFolder.create({
      data: { ...folderData, name: 'Nested', relative_path: 'Drop archive/Nested', parent_folder_id: root.id },
    });
    const createFile = (filename, folderId, roleId) => db.document.create({ data: {
      department_id: department.id, folder_id: folderId, inherits_folder_permissions: false,
      filename, file_type: 'txt', uploaded_by: owner.id,
      allowed_roles: { create: { role_id: roleId } },
    } });
    const visible = await createFile('zeta.txt', root.id, readerRole.id);
    docs.folderVisible = visible;
    const restricted = await createFile('alpha.txt', nested.id, otherRole.id);
    docs.folderRestricted = restricted;
    const ids = [visible.id, restricted.id];
    const list = (query) => request(app).get('/ai/documents').set('Authorization', bearer(owner)).query(query);
    const remove = (user) => request(app).delete(`/ai/folders/${root.id}`).set('Authorization', bearer(user));

    axios.post.mockImplementation(async (url) => url.endsWith('/points/scroll')
      ? { data: { result: { points: [] } } }
      : { data: { status: 'ok', result: { status: 'completed' } } });

    await db.organizationRole.update({
      where: { id: readerRole.id }, data: { permissions: [...readerRole.permissions, 'documents:delete'] },
    });
    try {
      const listing = await request(app).get('/ai/folders').set('Authorization', bearer(reader)).expect(200);
      expect(listing.body.folders).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: root.id, can_delete: true, department_name: department.name }),
        expect.objectContaining({ id: nested.id, _count: { children: 0, documents: 0 } }),
      ]));
      const search = { q: 'DROP ARCHIVE', sort: 'name', status: 'Indexed', limit: '1' };
      const first = await list(search).expect(200);
      expect(first.body.documents).toEqual([expect.objectContaining({ id: restricted.id, folder_path: 'Drop archive/Nested' })]);
      const second = await list({ ...search, cursor: first.body.nextCursor }).expect(200);
      expect(second.body.documents).toEqual([expect.objectContaining({ id: visible.id })]);
      expect(second.body.nextCursor).toBeNull();

      await remove(reader).expect(403);
      expect(await db.document.count({ where: { id: { in: ids } } })).toBe(2);
      await db.document.update({ where: { id: restricted.id }, data: { status: 'Processing' } });
      await list({ q: 'drop archive', status: 'Processing' }).expect(200).expect(({ body }) => {
        expect(body.documents.map(({ id }) => id)).toEqual([restricted.id]);
      });
      await remove(owner).expect(409);
      expect(await db.document.count({ where: { id: { in: ids } } })).toBe(2);
      expect(await db.documentIndexOperation.count({ where: { document_id: { in: ids } } })).toBe(0);
      await db.document.update({ where: { id: restricted.id }, data: { status: 'Indexed' } });

      await remove(owner).expect(202, { deleted: true, folder_count: 2, document_count: 2, index_sync_pending: true });
      expect(await db.documentFolder.count({ where: { id: { in: [root.id, nested.id] } } })).toBe(0);
      expect(await db.document.count({ where: { id: { in: ids } } })).toBe(0);
      expect(await db.document.findUnique({ where: { id: docs.stable.id } })).not.toBeNull();
      expect(await db.documentIndexOperation.findMany({ where: { document_id: { in: ids }, kind: 'Delete' } })).toHaveLength(2);

      axios.post.mockClear();
      for (const id of ids) {
        expect(await nextDocumentIndexOperation({ org_id: org.id, workspace_id: workspace.id, document_id: id })).toBe(true);
      }
      const calls = axios.post.mock.calls;
      expect(calls).toHaveLength(8);
      for (const [url, { filter }] of calls) {
        expect(url).toMatch(/\/points\/delete\?wait=true$/);
        expect(filter.must).toContainEqual({ key: 'workspace_id', match: { value: workspace.id } });
        expect(ids).toContain(filter.must.find(({ key }) => key === 'document_id').match.value);
      }
    } finally {
      await db.organizationRole.update({
        where: { id: readerRole.id }, data: { permissions: readerRole.permissions },
      });
    }
  });
});
