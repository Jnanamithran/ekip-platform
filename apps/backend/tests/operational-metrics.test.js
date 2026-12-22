const express = require('express');
const request = require('supertest');

const mockIngest = jest.fn();
const mockIndex = jest.fn();
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({
    documentIngestJob: { groupBy: mockIngest },
    documentIndexOperation: { groupBy: mockIndex },
  })),
}));

const metrics = require('../src/services/operationalMetrics');

test('protected scraping tracks streamed failures and preserves the existing JSON snapshot', async () => {
  const previous = process.env.AI_SERVICE_API_KEY;
  const key = 'local-test-key-for-metrics-1234567890';
  process.env.AI_SERVICE_API_KEY = key;
  mockIngest.mockResolvedValue([{ status: 'Pending', _count: { _all: 3 } }]);
  mockIndex.mockResolvedValue([{ kind: 'publish', _count: { _all: 2 } }]);
  const app = express();
  app.use(metrics.observe);
  app.post('/ai/ask', (req, res) => {
    res.write('event: progress\n\n');
    res.locals.metricsStatus = 502;
    res.end('event: error\n\n');
  });
  app.get('/metrics', metrics.prometheus);
  app.get('/ops/metrics', metrics.snapshot);

  try {
    await request(app).get('/metrics').expect(401);
    expect(mockIngest).not.toHaveBeenCalled();
    await request(app).post('/ai/ask').expect(200);
    const scrape = await request(app).get('/metrics').set('x-ekip-service-key', key).expect(200);
    expect(scrape.headers['content-type']).toMatch(/text\/plain;.*version=0\.0\.4/);
    expect(scrape.text).toContain('ekip_backend_request_duration_seconds_bucket{operation="document_ask",status="502",le="+Inf"} 1');
    expect(scrape.text).toContain('ekip_backend_ingest_jobs{status="Pending"} 3');
    expect(scrape.text).toContain('ekip_backend_index_backlog{kind="publish"} 2');

    const snapshot = await request(app).get('/ops/metrics').set('x-ekip-service-key', key).expect(200);
    expect(snapshot.body.requests).toEqual([{ operation: 'document_ask', status: 502, requests: 1, total_latency_ms: expect.any(Number) }]);

    mockIngest.mockRejectedValueOnce(new Error('private connection details'));
    const degraded = await request(app).get('/metrics').set('x-ekip-service-key', key).expect(200);
    expect(degraded.text).toContain('ekip_backend_queue_metrics_up 0');
    expect(degraded.text).not.toContain('private connection details');
  } finally {
    if (previous === undefined) delete process.env.AI_SERVICE_API_KEY;
    else process.env.AI_SERVICE_API_KEY = previous;
  }
});
