const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const limit = 50;
const ownerScope = ({ user_id, org_id, workspace_id }) => ({ user_id, org_id, workspace_id });

async function list(req, res) {
  try {
    const asOf = new Date();
    const scope = ownerScope(req.user);
    const access = documentAccessWhere(req.user);
    const subscriptions = await prisma.knowledgeSubscription.findMany({
      where: scope, orderBy: { created_at: 'desc' }, take: limit,
    });
    const followedDocuments = subscriptions.filter(({ kind }) => kind === 'document').map(({ target }) => target);
    const documents = followedDocuments.length ? await prisma.document.findMany({
      where: { ...access, id: { in: followedDocuments } },
      select: { id: true, filename: true },
    }) : [];
    const documentNames = new Map(documents.map(({ id, filename }) => [id, filename]));
    const rules = subscriptions.flatMap(({ kind, target, read_through }) => {
      const published_at = { gt: read_through, lte: asOf };
      if (kind === 'topic') {
        return [{ published_at, document: { filename: { contains: target, mode: 'insensitive' } } }];
      }
      if (!documentNames.has(target)) return [];
      return [{ published_at, OR: [{ document_id: target }, { supersedes: { document_id: target } }] }];
    });
    const changes = rules.length ? await prisma.documentVersion.findMany({
      where: { document: { ...access, status: 'Indexed' }, OR: rules },
      select: {
        id: true, number: true, published_at: true,
        document: { select: { id: true, filename: true, file_type: true } },
      },
      orderBy: [{ published_at: 'desc' }, { id: 'asc' }],
      take: limit,
    }) : [];
    return res.set('Cache-Control', 'no-store').json({
      as_of: asOf.toISOString(),
      subscriptions: subscriptions.map(({ id, kind, target }) => ({
        id, kind, label: kind === 'topic' ? target : documentNames.get(target) || 'Unavailable document',
      })),
      changes,
    });
  } catch (error) {
    logInternalError('[subscriptions] could not list changes', error);
    return res.status(500).json({ error: 'Could not load subscriptions' });
  }
}

async function follow(req, res) {
  const { kind } = req.body || {};
  const value = typeof req.body?.target === 'string' ? req.body.target.trim() : '';
  if (!['document', 'topic'].includes(kind) || !value || value.length > 100) {
    return res.status(400).json({ error: 'Choose an accessible document or enter a topic up to 100 characters' });
  }

  const scope = ownerScope(req.user);
  const target = kind === 'topic' ? value.toLowerCase() : value;
  try {
    const result = await prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'knowledge-subscriptions/' + scope.user_id}, 0))::text`;
      if (kind === 'document' && !await db.document.findFirst({
        where: { ...documentAccessWhere(req.user), id: target }, select: { id: true },
      })) return { status: 404, error: 'Document not found' };
      const identity = { ...scope, kind, target };
      const existing = await db.knowledgeSubscription.findUnique({
        where: { user_id_org_id_workspace_id_kind_target: identity }, select: { id: true },
      });
      if (existing) return { status: 200, id: existing.id };
      if (await db.knowledgeSubscription.count({ where: scope }) >= limit) {
        return { status: 409, error: 'You can follow up to 50 documents and topics' };
      }
      const created = await db.knowledgeSubscription.create({ data: identity, select: { id: true } });
      return { status: 201, id: created.id };
    });
    return res.status(result.status).json(result.error ? { error: result.error } : { id: result.id });
  } catch (error) {
    logInternalError('[subscriptions] could not follow', error);
    return res.status(500).json({ error: 'Could not follow this subscription' });
  }
}

async function unfollow(req, res, next) {
  try {
    await prisma.knowledgeSubscription.deleteMany({
      where: { ...ownerScope(req.user), id: req.params.id },
    });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

async function markRead(req, res, next) {
  const through = typeof req.body?.through === 'string' ? new Date(req.body.through) : null;
  if (!through || !Number.isFinite(through.valueOf()) || through > new Date()) {
    return res.status(400).json({ error: 'Provide the timestamp from the subscription report' });
  }
  try {
    await prisma.knowledgeSubscription.updateMany({
      where: { ...ownerScope(req.user), read_through: { lt: through } },
      data: { read_through: through },
    });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, follow, unfollow, markRead };
