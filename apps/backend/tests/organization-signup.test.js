const express = require('express');
const request = require('supertest');

// Simulated database state with a mutex matching pg_advisory_xact_lock
let orgCount = 0;
let lockChain = Promise.resolve();

function createMockPrisma() {
  const prisma = {
    organization: {
      count: jest.fn(async () => orgCount),
      create: jest.fn(async ({ data }) => {
        orgCount += 1;
        return {
          id: `org-${orgCount}`,
          name: data.name,
          workspaces: [{
            id: `ws-${orgCount}`,
            name: data.workspaces.create.name,
            departments: [{
              id: `dept-${orgCount}`,
              name: data.workspaces.create.departments.create.name,
            }],
          }],
        };
      }),
      update: jest.fn(async () => ({})),
    },
    organizationRole: {
      create: jest.fn(async ({ data }) => ({ id: 'role-1', ...data })),
    },
    user: {
      create: jest.fn(async ({ data }) => ({
        id: 'user-1',
        email: data.email,
        role_id: data.role_id,
      })),
    },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(async (fn) => {
      let release;
      const next = new Promise((resolve) => { release = resolve; });
      const prev = lockChain;
      lockChain = prev.then(() => next);
      await prev;
      try {
        return await fn(prisma);
      } finally {
        release();
      }
    }),
  };
  return prisma;
}

const mockPrisma = createMockPrisma();
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const { createOrganization } = require('../src/controllers/organization.controller');

const app = express();
app.use(express.json());
app.post('/organizations', createOrganization);

const validPayload = {
  organization_name: 'Acme Corp',
  workspace_name: 'HQ',
  department_name: 'General',
  admin_email: 'owner@acme.example',
  admin_password: 'StrongPassword!123',
};

beforeEach(() => {
  orgCount = 0;
  lockChain = Promise.resolve();
  jest.clearAllMocks();
});

test('first signup succeeds with 201 and creates the organization', async () => {
  const res = await request(app).post('/organizations').send(validPayload);

  expect(res.status).toBe(201);
  expect(res.body.organization.name).toBe('Acme Corp');
  expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
  expect(orgCount).toBe(1);
});

test('second signup returns 403 once an organization exists', async () => {
  const first = await request(app).post('/organizations').send(validPayload);
  expect(first.status).toBe(201);

  const second = await request(app).post('/organizations').send({
    ...validPayload,
    organization_name: 'Other Corp',
    admin_email: 'owner2@other.example',
  });

  expect(second.status).toBe(403);
  expect(second.body.error).toMatch(/already exists/i);
  expect(orgCount).toBe(1);
});

test('concurrent signups allow exactly one 201 and reject the other with 403', async () => {
  const [r1, r2] = await Promise.all([
    request(app).post('/organizations').send(validPayload),
    request(app).post('/organizations').send({
      ...validPayload,
      organization_name: 'Concurrent Corp',
      admin_email: 'owner2@concurrent.example',
    }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  expect(statuses).toEqual([201, 403]);
  expect(orgCount).toBe(1);
});
