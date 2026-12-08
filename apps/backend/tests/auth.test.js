process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const mockPrisma = {
  auditLog: { create: jest.fn() },
  user: { findUnique: jest.fn(), update: jest.fn() },
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    deleteMany: jest.fn(),
  },
};
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => mockPrisma),
}));

const app = require('../src/app');

const payload = {
  user_id: 'user-1',
  org_id: 'org-1',
  workspace_id: 'ws-1',
  department_id: 'dept-1',
  role: 'Manager',
};
// Mock user shape returned by the new authenticated middleware. Role and
// permissions come from the organization role record (read from the DB), and
// org_id is derived through the department -> workspace -> organization chain.
const ROLE_MANAGER = {
  id: 'role-manager',
  name: 'Manager',
  permissions: ['documents:search', 'documents:upload', 'documents:delete'],
  is_owner: false,
};
const ROLE_INTERN = {
  id: 'role-intern',
  name: 'Intern',
  permissions: ['documents:search'],
  is_owner: false,
};

function makeUser({ role = ROLE_MANAGER, isOwner = false } = {}) {
  return {
    id: 'user-1',
    email: 'a@test.com',
    active: true,
    role_id: role.id,
    department_id: 'dept-1',
    role,
    department: {
      name: 'Engineering',
      workspace_id: 'ws-1',
      workspace: {
        org_id: 'org-1',
        organization: { owner_user_id: isOwner ? 'user-1' : 'user-99' },
      },
    },
  };
}
const sign = (data, options) => jwt.sign(data, process.env.JWT_SECRET, options);

beforeEach(() => {
  mockPrisma.auditLog.create.mockReset();
  mockPrisma.refreshToken.create.mockClear();
  mockPrisma.user.findUnique.mockReset();
  mockPrisma.user.update.mockReset();
});

describe('Auth middleware', () => {
  test('valid token -> 200 on /auth/me', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${sign(payload)}`);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('Manager');
  });

  test('missing token -> 401', async () => {
    const res = await request(app).get('/auth/me');
    expect(res.status).toBe(401);
  });

  test('expired token -> 401', async () => {
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${sign(payload, { expiresIn: '-1s' })}`);
    expect(res.status).toBe(401);
  });

  test('tampered token -> 401', async () => {
    const tampered = sign(payload).slice(0, -5) + 'XXXXX';
    const res = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
  });

  test('Intern -> 403 on admin route', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser({ role: ROLE_INTERN }));
    const res = await request(app)
      .get('/admin/users')
      .set('Authorization', `Bearer ${sign({ ...payload, role: 'Intern' })}`);
    expect(res.status).toBe(403);
  });

  test('Manager -> 403 on admin route', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(makeUser());
    const res = await request(app)
      .get('/admin/users')
      .set('Authorization', `Bearer ${sign(payload)}`);
    expect(res.status).toBe(403);
  });
});

describe('Login protection', () => {
  test.each([
    ['success', undefined, 200, {}],
    ['failure', 'wrong_password', 401, {}],
    ['failure', 'unknown_email', 401, null],
    ['failure', 'missing_credentials', 400, null],
    ['failure', 'account_deactivated', 403, { active: false }],
    ['lockout', 'lockout_started', 401, { failed_login_attempts: 4 }],
    ['lockout', 'account_locked', 401, { locked_until: new Date('2099-01-01') }],
  ])('writes one %s audit row (%s)', async (status, reason, httpStatus, userFields) => {
    const email = `${reason || 'success'}@test.com`;
    const user = userFields && {
      ...makeUser(),
      email,
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 0,
      locked_until: null,
      ...userFields,
    };
    mockPrisma.user.findUnique.mockResolvedValue(user);
    let password = 'Password1!';
    if (reason === 'wrong_password' || reason === 'lockout_started') password = 'wrong';
    if (reason === 'missing_credentials') password = undefined;

    const res = await request(app).post('/auth/login')
      .set('X-Request-Id', 'login-audit-test')
      .set('User-Agent', 'auth-test')
      .send({ email, password });

    expect(res.status).toBe(httpStatus);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: `login.${status}`,
        status,
        actor_id: user?.id,
        actor_email: user?.email,
        org_id: user?.department.workspace.org_id,
        workspace_id: user?.department.workspace_id,
        resource_type: 'user',
        resource_id: user?.id,
        metadata: reason ? { status, reason } : { status },
        ip: expect.any(String),
        user_agent: 'auth-test',
        request_id: 'login-audit-test',
      }),
    });
  });

  test('unknown emails and wrong passwords both run a bcrypt comparison at the same cost', async () => {
    const passwordHash = bcrypt.hashSync('Password1!', 10);
    mockPrisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...makeUser(),
      password_hash: passwordHash,
      failed_login_attempts: 0,
      locked_until: null,
    });
    const compare = jest.spyOn(bcrypt, 'compare');

    try {
      const unknown = await request(app).post('/auth/login')
        .send({ email: 'unknown@test.com', password: 'wrong' });
      const known = await request(app).post('/auth/login')
        .send({ email: 'a@test.com', password: 'wrong' });

      expect(unknown.status).toBe(401);
      expect(known.status).toBe(401);
      expect(unknown.body).toEqual(known.body);
      expect(compare).toHaveBeenCalledTimes(2);
      const [[unknownPassword, dummyHash], [knownPassword, storedHash]] = compare.mock.calls;
      expect(unknownPassword).toBe('wrong');
      expect(knownPassword).toBe('wrong');
      expect(storedHash).toBe(passwordHash);
      expect(dummyHash).toMatch(/^\$2[aby]\$10\$[./A-Za-z0-9]{53}$/);
      expect(bcrypt.getRounds(dummyHash)).toBe(bcrypt.getRounds(storedHash));
    } finally {
      compare.mockRestore();
    }
  });

  test('unknown, locked, and wrong-password logins return the same response', async () => {
    const user = {
      ...makeUser(),
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 0,
      locked_until: null,
    };
    const lockedUntil = new Date(Date.now() + 60_000);
    mockPrisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...user, locked_until: lockedUntil })
      .mockResolvedValueOnce(user);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      for (const [email, password] of [
        ['unknown@test.com', 'wrong'],
        [user.email, 'Password1!'],
        [user.email, 'wrong'],
      ]) {
        const res = await request(app).post('/auth/login').send({ email, password });
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      }
      expect(warn.mock.calls.map(([, details]) => details)).toEqual([
        { reason: 'unknown_email' },
        { reason: 'account_locked', user_id: user.id, locked_until: lockedUntil },
        { reason: 'wrong_password', user_id: user.id, failed_login_attempts: 1, locked_until: null },
      ]);
      expect(mockPrisma.user.update).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  test('a wrong password after the lock expires counts as the first failure', async () => {
    const user = {
      ...makeUser(),
      password_hash: bcrypt.hashSync('Password1!', 4),
      failed_login_attempts: 5,
      locked_until: new Date(Date.now() - 60_000),
    };
    mockPrisma.user.findUnique.mockResolvedValue(user);

    const res = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: 'wrong' });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(mockPrisma.user.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { failed_login_attempts: 1, locked_until: null },
    });
  });

  test('deactivated account -> 403 ACCOUNT_DEACTIVATED', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-2',
      email: 'off@test.com',
      password_hash: bcrypt.hashSync('Password1!', 4),
      active: false,
    });
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'off@test.com', password: 'Password1!' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_DEACTIVATED');
  });

  test('5 failed logins -> 6th attempt is rate limited (429)', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/auth/login')
        .send({ email: 'locked@test.com', password: 'wrong' });
      expect(res.status).toBe(401);
    }
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'locked@test.com', password: 'wrong' });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
  });
});

test('only one concurrent refresh can rotate the same token', async () => {
  const record = {
    id: 'refresh-1',
    user_id: 'user-1',
    user: makeUser(),
    expires_at: new Date(Date.now() + 60_000),
  };
  // Both requests read the same row before either can consume it.
  let lookups = 0;
  let releaseLookups;
  const bothLookups = new Promise((resolve) => { releaseLookups = resolve; });
  mockPrisma.refreshToken.findUnique.mockImplementation(async () => {
    lookups += 1;
    if (lookups === 2) releaseLookups();
    await bothLookups;
    return record;
  });
  mockPrisma.refreshToken.deleteMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValueOnce({ count: 0 });

  const responses = await Promise.all([
    request(app).post('/auth/refresh').send({ refresh_token: 'original-token' }),
    request(app).post('/auth/refresh').send({ refresh_token: 'original-token' }),
  ]);

  expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
  expect(responses.find(({ status }) => status === 401).body).toEqual({ error: 'Invalid refresh token' });
  expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledTimes(2);
  expect(mockPrisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { id: record.id } });
  expect(mockPrisma.refreshToken.create).toHaveBeenCalledTimes(1);
});
