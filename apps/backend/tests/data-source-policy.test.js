const mockPrisma = {
  dataSource: { findFirst: jest.fn(), update: jest.fn() },
  dataSourceTableGrant: { deleteMany: jest.fn() },
  dataSourceRowPolicy: { deleteMany: jest.fn(), createMany: jest.fn() },
  dataSourceColumnGrant: { createMany: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  department: { findMany: jest.fn() },
  $transaction: jest.fn(),
};

jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));
jest.mock('../src/utils/audit', () => ({ log: jest.fn() }));

const { updateDataSourcePolicy } = require('../src/controllers/dataSourcePolicy.controller');

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

function request(body) {
  return {
    params: { id: 'source-1' },
    user: { org_id: 'org-1', workspace_id: 'workspace-1' },
    body,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockPrisma.dataSource.findFirst.mockResolvedValue({
    id: 'source-1',
    authorization_mode: 'UNCONFIGURED',
    schema_cache: {
      tables: [{
        schema: 'public',
        name: 'orders',
        columns: [{ name: 'id' }, { name: 'company_code' }],
      }],
    },
    workspace: { org_id: 'org-1' },
  });
  mockPrisma.dataSourceTableGrant.deleteMany.mockResolvedValue({});
  mockPrisma.dataSourceRowPolicy.deleteMany.mockResolvedValue({});
  mockPrisma.dataSourceRowPolicy.createMany.mockResolvedValue({});
  mockPrisma.dataSource.update.mockResolvedValue({});
  mockPrisma.$transaction.mockResolvedValue([]);
});

test('rejects row mappings to another organization without saving a policy', async () => {
  const res = response();
  await updateDataSourcePolicy(request({
    authorization_mode: 'MAPPED_ROW_POLICY',
    table_grants: [],
    row_policies: [{
      schema_name: 'public',
      table_name: 'orders',
      column_name: 'company_code',
      scope_type: 'organization',
      scope_id: 'another-org',
      external_value: 'company-7',
    }],
  }), res, jest.fn());

  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockPrisma.$transaction).not.toHaveBeenCalled();
});

test('saves an explicitly configured source inactive until activation', async () => {
  const res = response();
  await updateDataSourcePolicy(request({
    authorization_mode: 'DEDICATED_SOURCE',
    table_grants: [],
    row_policies: [],
  }), res, jest.fn());

  expect(res.json).toHaveBeenCalledWith({
    updated: true,
    is_active: false,
    authorization_mode: 'DEDICATED_SOURCE',
  });
  expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  expect(mockPrisma.dataSource.update).toHaveBeenCalledWith({
    where: { id: 'source-1' },
    data: {
      authorization_mode: 'DEDICATED_SOURCE',
      is_active: false,
      policy_version: { increment: 1 },
    },
  });
});
