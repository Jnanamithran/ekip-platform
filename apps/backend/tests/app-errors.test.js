const request = require('supertest');

process.env.FRONTEND_ORIGINS = 'http://frontend.test';

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn() }));
jest.mock('../src/routes/auth.routes', () => {
  const router = require('express').Router();
  router.get('/test-error', () => {
    throw new Error('private error detail');
  });
  return router;
});

const app = require('../src/app');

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
  } finally {
    log.mockRestore();
  }
});
