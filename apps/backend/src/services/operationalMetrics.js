const { timingSafeEqual } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const summaries = new Map();
const monitored = new Map([
  ['POST /ai/ask', 'document_ask'], ['POST /ai/sql/ask', 'sql_ask'],
  ['POST /ai/ingest', 'document_ingest'], ['POST /ai/compare', 'compare'],
]);

function observe(req, res, next) {
  const operation = monitored.get(req.method + ' ' + req.path);
  if (operation) {
    const start = performance.now();
    let recorded = false;
    const record = (status) => {
      if (recorded) return;
      recorded = true;
      const latency = Math.round(performance.now() - start);
      const key = operation + ':' + status;
      const summary = summaries.get(key) || { operation, status, requests: 0, total_latency_ms: 0 };
      summary.requests += 1;
      summary.total_latency_ms += latency;
      summaries.set(key, summary);
      console.info(JSON.stringify({ event: 'request.completed', operation, status, latency_ms: latency }));
    };
    res.once('finish', () => record(res.statusCode));
    res.once('close', () => record(res.writableFinished ? res.statusCode : 499));
  }
  next();
}

async function snapshot(req, res) {
  const expected = Buffer.from(process.env.AI_SERVICE_API_KEY || '');
  const provided = Buffer.from(req.get('x-ekip-service-key') || '');
  if (expected.length < 32 || provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
    return res.status(401).json({ error: 'Invalid service key' });
  }
  try {
    const [ingest, index] = await Promise.all([
      prisma.documentIngestJob.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.documentIndexOperation.groupBy({ by: ['kind'], _count: { _all: true } }),
    ]);
    return res.set('Cache-Control', 'no-store').json({
      requests: Array.from(summaries.values()),
      ingest: ingest.map(({ status, _count }) => ({ status, count: _count._all })),
      index_backlog: index.map(({ kind, _count }) => ({ kind, count: _count._all })),
    });
  } catch {
    return res.status(503).json({ error: 'Metrics unavailable' });
  }
}

module.exports = { observe, snapshot };
