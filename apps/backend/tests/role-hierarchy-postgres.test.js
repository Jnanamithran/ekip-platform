const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const axios = require('axios');
const { Client } = require('pg');
const request = require('supertest');

jest.mock('axios');
jest.mock('@prisma/client', () => {
  const actual = jest.requireActual('@prisma/client');
  const client = new actual.PrismaClient({ datasourceUrl: process.env.EKIP_ROLE_HIERARCHY_TEST_DSN });
  return { ...actual, PrismaClient: jest.fn(() => client) };
});

// Point this at a disposable PostgreSQL database or schema with Prisma migrations applied.
const integration = process.env.EKIP_ROLE_HIERARCHY_TEST_DSN ? describe : describe.skip;

integration('organization role hierarchy over the HTTP API', () => {
  let db;
  let app;
  let signAccessToken;
  let org;

  beforeAll(() => {
    process.env.JWT_SECRET = 'role-hierarchy-integration-test-signing-key';
    process.env.AI_SERVICE_API_KEY = 'role-hierarchy-integration-test-service-key';
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient();
    app = require('../src/app');
    ({ signAccessToken } = require('../src/utils/jwt'));
  });

  async function createTenant() {
    return db.$transaction(async (tx) => {
      const { id } = await tx.organization.create({ data: { name: 'Hierarchy test' } });
      const workspace = await tx.workspace.create({ data: { org_id: id, name: 'Main' } });
      const department = await tx.department.create({ data: { workspace_id: workspace.id, name: 'Ops' } });
      const managerPermissions = [
        'roles:manage', 'users:manage', 'documents:search',
        'playground:run', 'permissions:simulate_roles', 'permissions:simulate_users',
      ];
      const roles = {};
      for (const [position, name, permissions] of [
        [0, 'Default', []],
        [1, 'Junior', ['documents:search']],
        [2, 'Reader', ['documents:search']],
        [3, 'Administrator', managerPermissions],
        [4, 'Lead', managerPermissions],
        [5, 'Owner', []],
      ]) {
        roles[name] = await tx.organizationRole.create({
          data: { org_id: id, name, position, permissions, is_owner: name === 'Owner' },
        });
      }
      const users = {};
      for (const [name, role] of [
        ['owner', 'Owner'], ['admin', 'Administrator'], ['peer', 'Administrator'],
        ['lead', 'Lead'], ['reader', 'Reader'], ['junior', 'Junior'],
      ]) {
        users[name] = await tx.user.create({
          data: {
            email: `${name}-${randomUUID()}@example.test`, password_hash: 'fixture',
            role_id: roles[role].id, department_id: department.id,
          },
        });
      }
      await tx.organization.update({ where: { id }, data: { owner_user_id: users.owner.id } });
      return { id, roles, users, workspace, department };
    });
  }

  beforeEach(async () => {
    org = await createTenant();
    axios.post.mockReset();
  });

  afterEach(async () => {
    if (org) await db.documentIndexOperation.deleteMany({ where: { org_id: org.id } });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  function call(method, path, user = org.users.admin) {
    return request(app)[method](path).set('Authorization', `Bearer ${signAccessToken({ user_id: user.id })}`);
  }

  function rolePath(name) {
    return `/roles/${org.roles[name].id}`;
  }

  function reorder(name, destination, actor) {
    return call('patch', `${rolePath(name)}/reorder`, actor)
      .send({ target_role_id: org.roles[destination].id });
  }

  function selectRole(name) {
    return { role_id: org.roles[name].id, department_id: org.department.id };
  }

  test('backfills existing roles deterministically and rolls back without changing role data', async () => {
    const client = new Client({ connectionString: process.env.EKIP_ROLE_HIERARCHY_TEST_DSN });
    const migration = join(__dirname, '../src/prisma/migrations/20261218000000_add_role_positions');
    try {
      await client.connect();
      await client.query('SET search_path TO pg_temp');
      await client.query(`
        CREATE TEMP TABLE "OrganizationRole" (
          id text PRIMARY KEY, org_id text, name text, permissions text[], is_owner boolean, created_at timestamp
        );
        INSERT INTO "OrganizationRole" VALUES
          ('a1', 'a', 'Reader', ARRAY['documents:search'], false, '2026-01-01'),
          ('a2', 'a', 'Default', ARRAY[]::text[], false, '2026-01-01'),
          ('a3', 'a', 'Reader 2', ARRAY['documents:search'], false, '2026-01-01'),
          ('a4', 'a', 'Admin', ARRAY['roles:manage'], false, '2026-01-01'),
          ('a5', 'a', 'Owner', ARRAY['roles:manage'], true, '2026-01-01'),
          ('b1', 'b', 'Owner', ARRAY['roles:manage'], true, '2026-01-01');
      `);
      const original = (await client.query('SELECT * FROM "OrganizationRole" ORDER BY id')).rows;
      await client.query(readFileSync(join(migration, 'migration.sql'), 'utf8'));
      const ranked = (await client.query('SELECT * FROM "OrganizationRole" ORDER BY id')).rows;
      expect(ranked.map(({ position }) => position)).toEqual([1, 0, 2, 3, 4, 0]);
      expect(ranked.map(({ position: _position, ...role }) => role)).toEqual(original);
      await client.query(readFileSync(join(migration, 'down.sql'), 'utf8'));
      expect((await client.query('SELECT * FROM "OrganizationRole" ORDER BY id')).rows).toEqual(original);
      await client.query(readFileSync(join(migration, 'migration.sql'), 'utf8'));
      expect((await client.query('SELECT * FROM "OrganizationRole" ORDER BY id')).rows).toEqual(ranked);
    } finally {
      await client.end();
    }
  });

  test('backfills testing grants according to the previous access rules', async () => {
    const client = new Client({ connectionString: process.env.EKIP_ROLE_HIERARCHY_TEST_DSN });
    const migration = readFileSync(join(__dirname,
      '../src/prisma/migrations/20261219000000_add_testing_tool_permissions/migration.sql'), 'utf8');
    try {
      await client.connect();
      await client.query('SET search_path TO pg_temp');
      await client.query(`
        CREATE TEMP TABLE "OrganizationRole" (id text PRIMARY KEY, permissions text[], is_owner boolean);
        INSERT INTO "OrganizationRole" VALUES
          ('owner', ARRAY['audit:view'], true),
          ('roles', ARRAY['documents:search', 'roles:manage'], false),
          ('users', ARRAY['documents:search', 'users:manage'], false),
          ('manager', ARRAY['roles:manage', 'users:manage'], false),
          ('reader', ARRAY['documents:search'], false);
      `);
      await client.query(migration);
      await client.query(migration);
      const { rows } = await client.query('SELECT id, permissions FROM "OrganizationRole"');
      expect(Object.fromEntries(rows.map(({ id, permissions }) => [id, permissions]))).toEqual({
        owner: ['audit:view', 'permissions:simulate_roles', 'permissions:simulate_users', 'playground:run'],
        roles: ['documents:search', 'roles:manage', 'permissions:simulate_roles', 'playground:run'],
        users: ['documents:search', 'users:manage', 'permissions:simulate_users'],
        manager: ['roles:manage', 'users:manage'],
        reader: ['documents:search'],
      });
    } finally {
      await client.end();
    }
  });

  test('allows an Owner to delegate testing tools without granting management', async () => {
    const owner = org.users.owner;
    const permissions = ['documents:search', 'playground:run', 'permissions:simulate_roles'];
    const { body } = await call('get', '/roles', owner).expect(200);
    expect(body.permissions).toEqual(expect.arrayContaining([...permissions, 'permissions:simulate_users']));
    await call('patch', rolePath('Administrator'), owner).send({ permissions }).expect(200);
    await call('get', '/ai/playground/options').expect(200);
    const options = await call('get', '/ai/permission-simulator/options').expect(200);
    expect(options.body).toMatchObject({ can_simulate_roles: true, can_simulate_users: false, users: [] });
    await call('patch', rolePath('Junior')).send({ name: 'Changed' }).expect(403);
    await call('patch', `/admin/users/${org.users.junior.id}`).send({ email: 'changed@example.test' }).expect(403);
  });

  test.each(['Administrator', 'Lead'])('rejects direct edits, deletes, assignments and moves at rank %s', async (name) => {
    const roleId = org.roles[name].id;
    await call('patch', rolePath(name)).send({ name: 'Changed' }).expect(403);
    await call('delete', rolePath(name)).expect(403);
    await call('patch', `/admin/users/${org.users.junior.id}`).send({ role_id: roleId }).expect(403);
    await call('post', '/admin/users').send({
      email: 'new-reader@example.test', password: 'StrongFixturePassword123',
      role_id: roleId, department_id: org.department.id,
    }).expect(403);
    await reorder(name, 'Junior').expect(403);
    await reorder('Junior', name).expect(403);
    const events = await db.auditLog.findMany({ where: { org_id: org.id, status: 'failed' } });
    expect(events.map(({ action }) => action).sort()).toEqual([
      'role.assign', 'role.assign', 'role.delete', 'role.reorder', 'role.reorder', 'role.update',
    ]);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actor_id: org.users.admin.id, resource_id: roleId, action: 'role.update', created_at: expect.any(Date),
        metadata: expect.objectContaining({ before: expect.objectContaining({ position: org.roles[name].position }) }),
      }),
      expect.objectContaining({
        resource_id: org.users.junior.id, action: 'role.assign',
        metadata: expect.objectContaining({
          before: { role_id: org.roles.Junior.id, position: 1 },
          after: { role_id: roleId, position: org.roles[name].position },
        }),
      }),
    ]));
  });

  test.each(['admin', 'peer', 'lead'])('rejects mutations and password resets for user %s at or above actor rank', async (name) => {
    const path = `/admin/users/${org.users[name].id}`;
    await call('patch', path).send({ role_id: org.roles.Junior.id }).expect(403);
    await call('patch', path).send({ email: 'changed@example.test' }).expect(403);
    await call('patch', `${path}/deactivate`).expect(403);
    await call('patch', `${path}/reactivate`).expect(403);
    await call('post', `${path}/reset-password`).expect(403);
  });

  test('rejects permissions the actor lacks even on lower roles', async () => {
    const permissions = ['documents:delete'];
    await call('post', '/roles').send({ name: 'Deleter', permissions }).expect(403);
    await call('patch', rolePath('Reader')).send({ permissions }).expect(403);
    await call('patch', rolePath('Reader'), org.users.owner).send({ permissions }).expect(200);
    await call('patch', `/admin/users/${org.users.junior.id}`).send({ role_id: org.roles.Reader.id }).expect(403);
    await call('post', `/admin/users/${org.users.reader.id}/reset-password`).expect(403);
  });

  test('lets the Owner manage all custom roles and protects the last Owner', async () => {
    const owner = org.users.owner;
    const created = await call('post', '/roles', owner)
      .send({ name: 'Owner delegate', permissions: ['documents:delete'] }).expect(201);
    expect(created.body.role.position).toBe(0);
    const id = created.body.role.id;
    const path = `/roles/${id}`;
    await call('patch', `${path}/reorder`, owner).send({ target_role_id: org.roles.Administrator.id }).expect(200);
    await call('patch', rolePath('Lead'), owner).send({ name: 'Senior lead' }).expect(200);
    const leadPath = `/admin/users/${org.users.lead.id}`;
    await call('patch', leadPath, owner).send({ role_id: id }).expect(200);
    await call('post', `${leadPath}/reset-password`, owner).expect(200);
    await call('patch', `${leadPath}/deactivate`, owner).expect(200);
    await call('patch', `${leadPath}/reactivate`, owner).expect(200);
    await call('patch', leadPath, owner).send({ role_id: org.roles.Lead.id }).expect(200);
    await call('delete', path, owner).expect(200);
    const ownerPath = `/admin/users/${owner.id}`;
    await call('patch', ownerPath, owner).send({ role_id: org.roles.Junior.id }).expect(403);
    await call('patch', `${ownerPath}/deactivate`, owner).expect(403);
    await call('delete', rolePath('Owner'), owner).expect(403);
    await expect(db.organization.findUnique({ where: { id: org.id } }))
      .resolves.toMatchObject({ owner_user_id: owner.id });
  });

  async function addDocument(role, filename) {
    return db.document.create({
      data: {
        filename, file_type: 'txt', department_id: org.department.id, uploaded_by: org.users.owner.id,
        chunk_count: 1, allowed_roles: { create: { role_id: role.id } },
      },
    });
  }

  test('serializes reorders, keeps contiguous positions, and queues ACL sync only for permission edits', async () => {
    const document = await addDocument(org.roles.Reader, 'reader.txt');
    await Promise.all([
      reorder('Junior', 'Reader').expect(200),
      reorder('Default', 'Junior').expect(200),
    ]);
    const roles = await db.organizationRole.findMany({ where: { org_id: org.id }, orderBy: { position: 'asc' } });
    expect(roles.map(({ position }) => position)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(roles.slice(3).map(({ name }) => name)).toEqual(['Administrator', 'Lead', 'Owner']);
    expect(await db.documentIndexOperation.count({ where: { org_id: org.id } })).toBe(0);
    await expect(db.document.findUnique({ where: { id: document.id } }))
      .resolves.toMatchObject({ access_version: document.access_version });
    const result = await call('patch', rolePath('Reader')).send({ permissions: [] }).expect(200);
    expect(result.body.index_sync_pending).toBe(true);
    await expect(db.document.findUnique({ where: { id: document.id }, include: { allowed_roles: true } }))
      .resolves.toMatchObject({
        access_version: document.access_version + 1, allowed_roles: [{ role_id: org.roles.Reader.id }],
      });
    await expect(db.documentIndexOperation.findFirst({ where: { org_id: org.id } }))
      .resolves.toMatchObject({ kind: 'Access', document_id: document.id, workspace_id: org.workspace.id });
  });

  test('allows delegated create, edit, assign and delete below the actor with success audits', async () => {
    const { body: { role } } = await call('post', '/roles')
      .send({ name: 'Reviewer', permissions: ['documents:search'] }).expect(201);
    expect(role.position).toBe(0);
    await call('patch', `/roles/${role.id}`).send({ name: 'Review lead' }).expect(200);
    const path = `/admin/users/${org.users.junior.id}`;
    await call('patch', path).send({ role_id: role.id }).expect(200);
    await call('patch', path).send({ role_id: org.roles.Junior.id }).expect(200);
    await call('delete', `/roles/${role.id}`).expect(200);
    const roles = await db.organizationRole.findMany({ where: { org_id: org.id }, orderBy: { position: 'asc' } });
    expect(roles.map(({ position }) => position)).toEqual([0, 1, 2, 3, 4, 5]);
    const events = await db.auditLog.findMany({ where: { org_id: org.id, status: 'success' } });
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: 'role.create', metadata: expect.objectContaining({ before: null, after: expect.objectContaining({ position: 0 }) }),
      }),
      expect.objectContaining({
        action: 'role.assign', metadata: {
          before: { role_id: org.roles.Junior.id, position: 2 },
          after: { role_id: role.id, position: 0 },
        },
      }),
      expect.objectContaining({
        action: 'role.delete', metadata: expect.objectContaining({ before: expect.objectContaining({ position: 0 }), after: null }),
      }),
    ]));
  });

  test('isolates positions and management across tenants', async () => {
    const other = await createTenant();
    const foreign = other.roles.Junior.id;
    await call('patch', `/roles/${foreign}`).send({ name: 'Foreign edit' }).expect(404);
    await call('delete', `/roles/${foreign}`).expect(404);
    await call('patch', `${rolePath('Junior')}/reorder`).send({ target_role_id: foreign }).expect(404);
    await call('patch', `/admin/users/${org.users.junior.id}`).send({ role_id: foreign }).expect(404);
    await call('patch', `/admin/users/${other.users.junior.id}`).send({ role_id: org.roles.Reader.id }).expect(404);
    await reorder('Junior', 'Reader').expect(200);
    const result = await call('get', '/roles', other.users.admin).expect(200);
    expect(result.body.roles.map(({ id, position }) => [id, position]))
      .toEqual(Object.values(other.roles).reverse().map(({ id, position }) => [id, position]));
  });

  test('filters tool options and returns 403 to direct requests at or above the actor rank', async () => {
    const playground = await call('get', '/ai/playground/options').expect(200);
    expect(playground.body.roles.map(({ id }) => id).sort()).toEqual([
      org.roles.Junior.id, org.roles.Reader.id,
    ].sort());
    const simulator = await call('get', '/ai/permission-simulator/options').expect(200);
    expect(simulator.body.roles.map(({ id }) => id).sort()).toEqual([
      org.roles.Default.id, org.roles.Junior.id, org.roles.Reader.id,
    ].sort());
    expect(simulator.body.users.map(({ id }) => id).sort()).toEqual([org.users.junior.id, org.users.reader.id].sort());
    for (const name of ['Administrator', 'Lead']) {
      const selection = selectRole(name);
      await call('post', '/ai/playground').send({ ...selection, query: 'restricted' }).expect(403);
      await call('post', '/ai/playground/authorize-context')
        .set('x-ekip-service-key', process.env.AI_SERVICE_API_KEY)
        .send({ ...selection, document_ids: [] }).expect(403);
      await call('post', '/ai/permission-simulator')
        .send({ selection: { kind: 'role', ...selection }, query: 'restricted' }).expect(403);
    }
    for (const name of ['peer', 'lead']) {
      await call('post', '/ai/permission-simulator')
        .send({ selection: { kind: 'user', user_id: org.users[name].id }, query: 'restricted' }).expect(403);
    }
    expect(axios.post).not.toHaveBeenCalled();
    const ownerOptions = await call('get', '/ai/playground/options', org.users.owner).expect(200);
    expect(ownerOptions.body.roles.map(({ id }) => id)).toEqual(
      expect.arrayContaining([org.roles.Lead.id, org.roles.Administrator.id, org.roles.Owner.id]),
    );
  });

  test.each(['playground', 'permission-simulator'])('withholds %s results if a reorder invalidates the selection', async (tool) => {
    const doc = await addDocument(org.roles.Reader, 'restricted.txt');
    const row = { document_id: doc.id, chunk_id: 'chunk-1', page_num: 1, text: 'Restricted chunk', score: 1 };
    axios.post.mockImplementationOnce(async () => {
      await reorder('Reader', 'Administrator', org.users.owner).expect(200);
      return { data: {
        chunks: [row], stages: { dense: [row], bm25: [], rrf: [], reranker: [] }, sources: [row],
        context_document_versions: { [doc.id]: doc.access_version }, answer: row.text,
      } };
    });
    const selection = selectRole('Reader');
    const response = await call('post', `/ai/${tool}`).send({
      ...selection, selection: { kind: 'role', ...selection }, query: 'restricted',
    }).expect(409);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(response.text).not.toContain(row.text);
    expect(response.body).not.toHaveProperty('stages');
    expect(response.body).not.toHaveProperty('chunks');
  });

  test('keeps caller-restricted chunks out when a reorder makes another role selectable', async () => {
    const shared = await addDocument(org.roles.Lead, 'shared.txt');
    await db.documentRoleAccess.create({ data: { document_id: shared.id, role_id: org.roles.Administrator.id } });
    const restricted = await addDocument(org.roles.Lead, 'restricted.txt');
    await reorder('Lead', 'Junior', org.users.owner).expect(200);
    const candidate = (document, text) => ({
      document_id: document.id, chunk_id: document.id, page_num: 1, text, score: 1,
    });
    axios.post.mockResolvedValueOnce({ data: {
      chunks: [candidate(shared, 'Shared chunk'), candidate(restricted, 'Restricted chunk')],
    } });
    const selection = selectRole('Lead');
    const result = await call('post', '/ai/permission-simulator')
      .send({ selection: { kind: 'role', ...selection }, query: 'chunks' }).expect(200);
    expect(result.body.documents.map(({ id }) => id)).toEqual([shared.id]);
    expect(result.body.chunks.map(({ text }) => text)).toEqual(['Shared chunk']);
    expect(result.text).not.toContain('Restricted chunk');
    await call('post', '/ai/playground/authorize-context')
      .set('x-ekip-service-key', process.env.AI_SERVICE_API_KEY)
      .send({ ...selection, document_ids: [shared.id, restricted.id] })
      .expect(200, { documents: { [shared.id]: shared.access_version } });
  });
});
