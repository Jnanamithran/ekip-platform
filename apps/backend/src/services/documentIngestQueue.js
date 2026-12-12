const { logInternalError } = require('../utils/logging');
const { randomUUID } = require('node:crypto');

const MAX_ATTEMPTS = 3;
const LEASE_MS = 60_000;
const HEARTBEAT_MS = 15_000;

function currentLease(documentId, leaseId) {
  return {
    document_id: documentId, lease_id: leaseId, status: 'Running', lease_expires_at: { gt: new Date() },
  };
}

async function claimDocumentJob(prisma) {
  const now = new Date();
  const available = { OR: [
    { status: { in: ['Queued', 'Retrying'] }, available_at: { lte: now } },
    { status: 'Running', lease_expires_at: { lte: now } },
  ] };
  const job = await prisma.documentIngestJob.findFirst({
    where: available, orderBy: [{ available_at: 'asc' }, { document_id: 'asc' }],
  });
  if (!job) return null;
  const leaseId = randomUUID();
  const exhausted = job.attempts >= MAX_ATTEMPTS;
  const attempts = exhausted ? job.attempts : job.attempts + 1;
  return prisma.$transaction(async (db) => {
    const claimed = await db.documentIngestJob.updateMany({
      where: { ...available, document_id: job.document_id, lease_id: job.lease_id, attempts: job.attempts },
      data: { status: 'Running', attempts, lease_id: leaseId, lease_expires_at: new Date(Date.now() + LEASE_MS) },
    });
    if (!claimed.count) return null;
    await db.document.update({
      where: { id: job.document_id },
      data: { stage: `Indexing attempt ${attempts} of ${MAX_ATTEMPTS}`, progress: 5 },
    });
    return { ...job, attempts, lease_id: leaseId, abandoned_version: job.lease_id, exhausted };
  });
}

class IngestLeaseLost extends Error {}

async function runDocumentJob(prisma, processJob, retryDetails) {
  const job = await claimDocumentJob(prisma);
  if (!job) return false;
  const where = () => currentLease(job.document_id, job.lease_id);
  async function renew() {
    const renewed = await prisma.documentIngestJob.updateMany({
      where: where(), data: { lease_expires_at: new Date(Date.now() + LEASE_MS) },
    });
    if (!renewed.count) throw new IngestLeaseLost();
  }
  const heartbeat = setInterval(() => {
    renew().catch((error) => {
      if (!(error instanceof IngestLeaseLost)) logInternalError('[ingest-worker] lease renewal failed', error);
    });
  }, HEARTBEAT_MS);
  heartbeat.unref();

  async function complete(document, indexed, publish, retired, edition) {
    await prisma.$transaction(async (db) => {
      const changed = await db.documentIngestJob.updateMany({
        where: where(), data: {
          status: 'Complete', lease_id: null, lease_expires_at: null,
          replacement_storage_key: null, replacement_sha256: null,
        },
      });
      if (!changed.count) throw new IngestLeaseLost();
      const published = await db.document.updateMany({
        where: {
          id: document.id, status: 'Processing',
          access_version: document.access_version, index_version: document.index_version,
        },
        data: indexed,
      });
      if (!published.count) throw new Error('Document access changed while indexing');
      await publish();
      if (edition) await db.documentVersion.create({ data: edition });
      if (retired) await db.documentIndexCleanup.create({ data: retired });
    }, { timeout: 20_000 });
  }

  try {
    await processJob(job, { renew, complete });
  } catch (error) {
    if (error instanceof IngestLeaseLost) return true;
    const { retryable, message } = retryDetails(error);
    const retry = retryable && !job.exhausted && job.attempts < MAX_ATTEMPTS;
    await prisma.$transaction(async (db) => {
      const changed = await db.documentIngestJob.updateMany({
        where: where(), data: {
          status: retry ? 'Retrying' : 'Failed', lease_expires_at: null,
          available_at: new Date(Date.now() + 5000 * job.attempts),
        },
      });
      if (!changed.count) return;
      await db.document.update({
        where: { id: job.document_id }, data: {
          status: retry ? 'Processing' : job.previous_status || 'Failed',
          stage: retry ? `Retry scheduled after attempt ${job.attempts} of ${MAX_ATTEMPTS}. ${message}`
            : `${job.previous_status ? 'Re-index failed. ' : ''}${message}`,
          progress: retry ? 5 : job.previous_progress ?? 0,
        },
      });
    });
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

function startDocumentWorker(run, name = 'ingest-worker') {
  async function poll() {
    try {
      await run();
    } catch (error) {
      logInternalError(`[${name}] poll failed`, error);
    } finally {
      setTimeout(poll, 1000).unref();
    }
  }
  setTimeout(poll, 0).unref();
}

module.exports = { currentLease, runDocumentJob, startDocumentWorker };
