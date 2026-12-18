const { PrismaClient } = require('@prisma/client');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const retentionDays = Math.min(3650, Math.max(1,
  Number.parseInt(process.env.RETRIEVAL_TRACE_RETENTION_DAYS || '30', 10) || 30));

async function purgeExpiredRetrievalTraces() {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  try {
    await prisma.retrievalTrace.deleteMany({ where: { created_at: { lt: cutoff } } });
  } catch (error) {
    logInternalError('[retrieval-traces] retention cleanup failed', error);
  }
}

function startRetrievalTraceRetention() {
  void purgeExpiredRetrievalTraces();
  const timer = setInterval(purgeExpiredRetrievalTraces, 24 * 60 * 60 * 1000);
  timer.unref();
}

module.exports = { startRetrievalTraceRetention };
