const { transitions, matchesDraftBase } = require('../src/services/documentApproval');

test('requires submission before approval and supports returning a review to draft', () => {
  expect(transitions.submit).toEqual({ from: 'Draft', to: 'Review' });
  expect(transitions.return).toEqual({ from: 'Review', to: 'Draft' });
  expect(transitions.approve).toEqual({ from: 'Review', to: 'Approved' });
});

test('permits first approval only while the destination has no existing edition', () => {
  const draft = { base_document_id: null, base_index_version: null, base_access_version: null };
  expect(matchesDraftBase(draft, null)).toBe(true);
  expect(matchesDraftBase(draft, { id: 'new', index_version: 'first', access_version: 1, status: 'Indexed' })).toBe(false);
});

test('pins approvals for revised documents to the edition and grant revision that were reviewed', () => {
  const draft = { base_document_id: 'doc', base_index_version: 'original', base_access_version: 1 };
  const original = { id: 'doc', index_version: 'original', access_version: 1, status: 'Indexed' };
  expect(matchesDraftBase(draft, original)).toBe(true);
  expect(matchesDraftBase(draft, { ...original, index_version: 'replacement' })).toBe(false);
  expect(matchesDraftBase(draft, { ...original, access_version: 2 })).toBe(false);
  expect(matchesDraftBase(draft, { ...original, status: 'Processing' })).toBe(false);
  expect(matchesDraftBase(draft, null)).toBe(false);
});

jest.mock('fs/promises', () => ({ readFile: jest.fn() }));
jest.mock('../src/utils/audit');
jest.mock('../src/services/documentAuthorization', () => ({
  documentAccessWhere: jest.fn(() => ({})),
  validateDocumentDepartment: jest.fn().mockResolvedValue({ departmentId: 'department' }),
  validateAllowedRoleIds: jest.fn().mockResolvedValue({ roleIds: ['role'] }),
}));
jest.mock('../src/services/documentFolders', () => ({
  resolveDocumentFolder: jest.fn().mockResolvedValue({ folderId: null, roleIds: ['role'] }),
  lockDocumentFolders: jest.fn().mockResolvedValue(undefined),
}));

const mockPrisma = {
  documentDraft: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  user: { findUnique: jest.fn() },
  department: { findFirst: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  document: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const fs = require('fs/promises');
const { createHash } = require('crypto');
const audit = require('../src/utils/audit');
const { listDrafts, transitionDraft } = require('../src/controllers/ai.controller');

describe('draft approval authorization', () => {
  const source = Buffer.from('reviewed draft content');
  const draft = {
    id: 'draft', state: 'Review', uploaded_by: 'author',
    org_id: 'org', workspace_id: 'workspace', department_id: 'department',
    filename: 'review.txt', storage_key: '62c39a8c-a0fb-4fb5-9980-73670a187c5a.txt',
    role_ids: ['role'], content_sha256: createHash('sha256').update(source).digest('hex'),
    base_document_id: null, base_index_version: null, base_access_version: null,
  };
  const reviewer = { org_id: 'org', workspace_id: 'workspace', permissions: ['documents:manage_access'] };

  function response() {
    return { status: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), json: jest.fn() };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.documentDraft.findFirst.mockResolvedValue(draft);
  });

  test.each([false, true])('rejects self-approval before accessing the draft source (owner=%s)', async (is_owner) => {
    const req = { user: { ...reviewer, user_id: 'author', is_owner }, params: { id: draft.id, action: 'approve' } };
    const res = response();
    await transitionDraft(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(fs.readFile).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(req, 'document.approve', { type: 'document_draft', id: draft.id }, {
      status: 'failed', reason: 'self_approval',
    });
  });

  test('keeps return available and permits approval only for another reviewer in the draft list', async () => {
    mockPrisma.documentDraft.findMany.mockResolvedValue([draft, { ...draft, id: 'other-draft', uploaded_by: 'other' }]);
    const res = response();
    await listDrafts({ user: { ...reviewer, user_id: 'author' }, query: {} }, res);
    expect(res.json.mock.calls[0][0].drafts).toMatchObject([
      { id: 'draft', owned: true, can_decide: true, can_approve: false },
      { id: 'other-draft', owned: false, can_decide: true, can_approve: true },
    ]);
  });

  test('queues a reviewed draft when approved by another authorized user', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'author', active: true, role_id: 'role', department_id: 'department',
      role: { id: 'role', name: 'Author', permissions: ['documents:upload'], org_id: 'org' },
      department: {
        workspace_id: 'workspace', workspace: { org_id: 'org', organization: { owner_user_id: 'owner' } },
      },
    });
    mockPrisma.department.findFirst.mockResolvedValue({ id: 'department' });
    mockPrisma.organizationRole.findMany.mockResolvedValue([{ id: 'role' }]);
    mockPrisma.document.findFirst.mockResolvedValue(null);
    mockPrisma.document.findMany.mockResolvedValue([]);
    mockPrisma.document.create.mockResolvedValue({ id: 'published-document', status: 'Processing' });
    mockPrisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([draft]);
    mockPrisma.$transaction.mockImplementation((transaction) => transaction(mockPrisma));
    fs.readFile.mockResolvedValue(source);

    const req = { user: { ...reviewer, user_id: 'reviewer' }, params: { id: draft.id, action: 'approve' } };
    const res = response();
    await transitionDraft(req, res);
    expect(res.json).toHaveBeenCalledWith({ state: 'Approved', document_id: 'published-document' });
    expect(mockPrisma.documentDraft.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: { state: 'Approved', storage_key: null, decided_by: 'reviewer', approved_document_id: 'published-document' },
    });
    expect(audit.log).toHaveBeenCalledWith(req, 'document.approve', { type: 'document_draft', id: draft.id }, {
      document_id: 'published-document',
    });
  });
});
