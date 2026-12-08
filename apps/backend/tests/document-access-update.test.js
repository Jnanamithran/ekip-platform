jest.mock('axios');

const mockPrisma = {
  document: { findFirst: jest.fn(), update: jest.fn() },
  department: { findFirst: jest.fn() },
  organizationRole: { findMany: jest.fn() },
  documentRoleAccess: { deleteMany: jest.fn(), createMany: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const axios = require('axios');
const { updateDocumentAccess } = require('../src/controllers/ai.controller');

const oldAccess = { allowed_role_ids: ['old-role'], department_id: 'old-department' };
const newAccess = { allowed_role_ids: ['new-role'], department_id: 'new-department' };
const req = {
  params: { id: 'document-1' },
  user: { org_id: 'org-1', workspace_id: 'workspace-1', is_owner: true },
  body: newAccess,
};
const collections = ['ekip_documents', 'ekip_visual_documents', 'ekip_visual_documents_maxsim'];

async function requestUpdate() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await updateDocumentAccess(req, res);
  return res;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  axios.get.mockResolvedValue({ data: { status: 'ok' } });
  mockPrisma.department.findFirst.mockResolvedValue({ id: newAccess.department_id });
  mockPrisma.organizationRole.findMany.mockResolvedValue([{ id: 'new-role' }]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function simulateAccessUpdate(failurePhase, failuresRemaining) {
  let savedAccess = oldAccess;
  const indexedAccess = new Map(collections.map((collection) => [collection, oldAccess]));
  const failures = jest.fn();
  const failIfNeeded = (phase) => {
    if (failurePhase === phase && failuresRemaining > 0) {
      failuresRemaining -= 1;
      failures();
      throw new Error(`Simulated ${phase} failure`);
    }
  };

  mockPrisma.document.findFirst.mockImplementation(async () => ({
    id: req.params.id,
    department_id: savedAccess.department_id,
    status: 'Indexed',
  }));
  mockPrisma.$transaction.mockImplementation(async () => {
    expect([...indexedAccess.values()].map((access) => access.allowed_role_ids))
      .toEqual([[], [], []]);
    failIfNeeded('save');
    savedAccess = newAccess;
  });
  axios.post.mockImplementation(async (url, { payload, filter }) => {
    const [, collection] = url.match(/\/collections\/([^/]+)\/points\/payload/);
    expect(filter.must).toEqual([
      { key: 'document_id', match: { value: req.params.id } },
      { key: 'org_id', match: { value: req.user.org_id } },
    ]);
    const publishing = payload.allowed_role_ids.length > 0;
    if (publishing) expect(savedAccess).toEqual(newAccess);
    if (collection === 'ekip_visual_documents') {
      failIfNeeded(publishing ? 'publish' : 'revoke');
    }
    indexedAccess.set(collection, { ...indexedAccess.get(collection), ...payload });
    return { data: { status: 'ok' } };
  });

  return { failures, indexedAccess, savedAccess: () => savedAccess };
}

test.each(['revoke', 'save', 'publish'])('retries once after a transient %s failure', async (phase) => {
  const state = simulateAccessUpdate(phase, 1);

  const res = await requestUpdate();

  expect(state.failures).toHaveBeenCalledTimes(1);
  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({ updated: true, ...newAccess });
  expect(state.savedAccess()).toEqual(newAccess);
  expect([...state.indexedAccess.values()]).toEqual([newAccess, newAccess, newAccess]);
});

test.each(['save', 'publish'])('reports repeated %s failure and allows a later save to recover', async (phase) => {
  const state = simulateAccessUpdate(phase, 2);
  const failed = await requestUpdate();

  expect(state.failures).toHaveBeenCalledTimes(2);
  expect(failed.status).toHaveBeenCalledWith(500);
  expect(failed.json).toHaveBeenCalledWith({
    code: 'DOCUMENT_ACCESS_SYNC_FAILED',
    error: expect.stringMatching(/Save the access settings again.*re-index/),
  });
  expect(state.savedAccess()).toEqual(phase === 'save' ? oldAccess : newAccess);
  expect(state.indexedAccess.get('ekip_visual_documents').allowed_role_ids).toEqual([]);

  const recovered = await requestUpdate();

  expect(recovered.status).not.toHaveBeenCalled();
  expect(recovered.json).toHaveBeenCalledWith({ updated: true, ...newAccess });
  expect([...state.indexedAccess.values()]).toEqual([newAccess, newAccess, newAccess]);
});
