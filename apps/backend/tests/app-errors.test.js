const request = require('supertest');

process.env.FRONTEND_ORIGINS = 'http://frontend.test';

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn() }));
jest.mock('../src/middleware/auth.middleware', () => ({
  authenticate: (req, res, next) => next(),
  requirePermission: () => (req, res, next) => next(),
  requireAnyPermission: () => (req, res, next) => next(),
}));
jest.mock('../src/controllers/ai.controller', () => ({
  ...jest.requireActual('../src/controllers/ai.controller'),
  ingest: jest.fn((req, res) => res.sendStatus(204)),
}));
jest.mock('../src/routes/auth.routes', () => {
  const router = require('express').Router();
  router.post('/test-json', (req, res) => res.sendStatus(204));
  router.get('/test-error', () => {
    throw new Error('private error detail');
  });
  return router;
});

const app = require('../src/app');

test('health responses include security headers', async () => {
  const res = await request(app).get('/health');

  expect(res.status).toBe(200);
  expect(res.headers['content-security-policy']).toBeDefined();
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  expect(res.headers['x-powered-by']).toBeUndefined();
});

test('JSON bodies are accepted at 100 KiB and rejected above it', async () => {
  const body = JSON.stringify({ text: '' });
  const text = 'a'.repeat(100 * 1024 - Buffer.byteLength(body));
  await request(app).post('/auth/test-json').send({ text }).expect(204);

  const res = await request(app).post('/auth/test-json')
    .set('Origin', 'http://frontend.test')
    .send({ text: text + 'a' });

  expect(res.status).toBe(413);
  expect(res.body).toEqual({ error: 'Payload Too Large' });
  expect(res.headers['access-control-allow-origin']).toBe('http://frontend.test');
  expect(res.headers['x-content-type-options']).toBe('nosniff');
});

test('an oversized upload returns 413 JSON', async () => {
  const res = await request(app).post('/ai/ingest')
    .set('Authorization', 'Bearer test-token')
    .attach('file', Buffer.alloc(50 * 1024 * 1024 + 1), 'document.pdf');

  expect(require('../src/controllers/ai.controller').ingest).not.toHaveBeenCalled();

  expect(res.status).toBe(413);
  expect(res.headers['content-type']).toMatch(/^application\/json\b/);
  expect(res.body).toEqual({ error: 'Payload Too Large' });
});

test('malformed JSON returns a JSON client error without parser details', async () => {
  const res = await request(app).post('/auth/login')
    .set('Origin', 'http://frontend.test')
    .type('json')
    .send('{"password":"sensitive-input",}');

  expect(res.status).toBe(400);
  expect(res.headers['access-control-allow-origin']).toBe('http://frontend.test');
  expect(res.headers['content-type']).toMatch(/^application\/json\b/);
  expect(res.body).toEqual({ error: 'Bad Request' });
});

test('an unhandled route error returns JSON without exposing private details', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const res = await request(app).get('/auth/test-error');

    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/json\b/);
    expect(res.body).toEqual({ error: 'Internal Server Error' });
    expect(log).toHaveBeenCalledWith('[backend] Unhandled request error', { status: 500 });
  } finally {
    log.mockRestore();
  }
});
