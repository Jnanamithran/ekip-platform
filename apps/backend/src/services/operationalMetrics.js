const { timingSafeEqual } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const summaries = new Map();
const latencyBuckets = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40, 60, 120, 300, 900];
const monitored = new Map([
  ['POST /ai/ask', 'document_ask'], ['POST /ai/sql/ask', 'sql_ask'],
  ['POST /v1/ask', 'public_ask'],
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
      const summary = summaries.get(key) || {
        operation, status, requests: 0, total_latency_ms: 0, buckets: latencyBuckets.map(() => 0),
      };
      summary.requests += 1;
      summary.total_latency_ms += latency;
      latencyBuckets.forEach((bound, index) => {
        if (latency <= bound * 1000) summary.buckets[index] += 1;
      });
      summaries.set(key, summary);
      console.info(JSON.stringify({ event: 'request.completed', operation, status, latency_ms: latency }));
    };
    const status = () => res.locals?.metricsStatus || res.statusCode;
    res.once('finish', () => record(status()));
    res.once('close', () => record(res.writableFinished ? status() : 499));
  }
  next();
}

function hasServiceKey(req) {
  const expected = Buffer.from(process.env.AI_SERVICE_API_KEY || '');
  const provided = Buffer.from(req.get('x-ekip-service-key') || '');
  return expected.length >= 32 && provided.length === expected.length && timingSafeEqual(expected, provided);
}

async function backlogs() {
  const [ingest, index] = await Promise.all([
    prisma.documentIngestJob.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.documentIndexOperation.groupBy({ by: ['kind'], _count: { _all: true } }),
  ]);
  return {
    ingest: ingest.map(({ status, _count }) => ({ status, count: _count._all })),
    index_backlog: index.map(({ kind, _count }) => ({ kind, count: _count._all })),
  };
}

async function snapshot(req, res) {
  if (!hasServiceKey(req)) return res.status(401).json({ error: 'Invalid service key' });
  try {
    const queues = await backlogs();
    return res.set('Cache-Control', 'no-store').json({
      requests: Array.from(summaries.values(), ({ operation, status, requests, total_latency_ms }) =>
        ({ operation, status, requests, total_latency_ms })),
      ...queues,
    });
  } catch {
    return res.status(503).json({ error: 'Metrics unavailable' });
  }
}

async function prometheus(req, res) {
  if (!hasServiceKey(req)) return res.status(401).json({ error: 'Invalid service key' });
  const name = 'ekip_backend_request_duration_seconds';
  const lines = [`# TYPE ${name} histogram`];
  for (const { operation, status, requests, total_latency_ms, buckets } of summaries.values()) {
    const labels = `operation="${operation}",status="${status}"`;
    latencyBuckets.forEach((bound, index) => lines.push(`${name}_bucket{${labels},le="${bound}"} ${buckets[index]}`));
    lines.push(`${name}_bucket{${labels},le="+Inf"} ${requests}`,
      `${name}_sum{${labels}} ${total_latency_ms / 1000}`, `${name}_count{${labels}} ${requests}`);
  }
  lines.push('# TYPE ekip_backend_queue_metrics_up gauge');
  try {
    const { ingest, index_backlog: index } = await backlogs();
    lines.push('ekip_backend_queue_metrics_up 1', '# TYPE ekip_backend_ingest_jobs gauge');
    for (const { status, count } of ingest) lines.push(`ekip_backend_ingest_jobs{status=${JSON.stringify(status)}} ${count}`);
    lines.push('# TYPE ekip_backend_index_backlog gauge');
    for (const { kind, count } of index) lines.push(`ekip_backend_index_backlog{kind=${JSON.stringify(kind)}} ${count}`);
  } catch {
    lines.push('ekip_backend_queue_metrics_up 0');
  }
  return res.set('Cache-Control', 'no-store').type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
}

module.exports = { observe, snapshot, prometheus };
