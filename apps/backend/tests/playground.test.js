process.env.JWT_SECRET = 'playground-test-jwt-secret-that-is-at-least-32-chars';
process.env.AI_SERVICE_API_KEY = 'playground-test-service-key-that-is-at-least-32-chars';

const request = require('supertest');
const { signAccessToken } = require('../src/utils/jwt');

const mockPrisma = {
  user: { findUnique: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));

const app = require('../src/app');
const TOKEN = signAccessToken({ user_id: 'owner-1' });

beforeEach(() => {
  mockPrisma.user.findUnique.mockResolvedValue({
    id: 'owner-1',
    active: true,
    session_version: 0,
    role_id: 'role-1',
    department_id: 'dept-1',
    role: { name: 'Owner', permissions: ['documents:search', 'playground:run'], scope: 'organization' },
    department: { workspace_id: 'main', workspace: { org_id: 'org', organization: { owner_user_id: 'owner-1' } } },
  });
});

test('all RAG Playground endpoints are hidden and return 404', async () => {
  await request(app).get('/ai/playground/options').set('Authorization', `Bearer ${TOKEN}`).expect(404);
  await request(app).get('/ai/playground/traces').set('Authorization', `Bearer ${TOKEN}`).expect(404);
  await request(app).get('/ai/playground/traces/trace-1').set('Authorization', `Bearer ${TOKEN}`).expect(404);
  await request(app).post('/ai/playground').set('Authorization', `Bearer ${TOKEN}`).send({ query: 'test' }).expect(404);
  await request(app).post('/ai/playground/authorize-context').set('Authorization', `Bearer ${TOKEN}`).set('x-ekip-service-key', process.env.AI_SERVICE_API_KEY).send({}).expect(404);
});
