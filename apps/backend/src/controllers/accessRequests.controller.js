const { PrismaClient } = require('@prisma/client');
const { principalSelect, principalFromUser } = require('../services/userPrincipal');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { queueDocumentIndexOperation } = require('../services/documentIndexOperations');
const { topicTerms, relevantTitle } = require('../services/accessRequestMatching');
const audit = require('../utils/audit');

const prisma = new PrismaClient();
const tenant = ({ org_id, workspace_id }) => ({ org_id, workspace_id });
const requestedTransition = { approve: 'Approved', deny: 'Denied', revoke: 'Revoked' };

async function requestAccess(req, res, next) {
  const historyId = req.body?.history_id;
  if (typeof historyId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(historyId)) {
    return res.status(400).json({ error: 'Choose an unanswered document question' });
  }
  try {
    const scope = tenant(req.user);
    const entry = await prisma.aiAnswerHistory.findFirst({
      where: { id: historyId, user_id: req.user.user_id, ...scope, sql: null, has_answer: false },
      select: { question: true, sources: true },
    });
    if (!entry || !Array.isArray(entry.sources) || entry.sources.length) {
      return res.status(404).json({ error: 'Unanswered question not found' });
    }
    const key = { requester_id: req.user.user_id, history_id: historyId };
    const result = await prisma.documentAccessRequest.upsert({
      where: { requester_id_history_id: key },
      create: { ...scope, ...key, question: entry.question },
      update: {},
      select: { id: true, state: true },
    });
    if (result.state === 'Pending') await audit.log(req, 'request', { type: 'document_access_request', id: result.id });
    return res.set('Cache-Control', 'no-store').status(202).json({ state: result.state });
  } catch (error) {
    return next(error);
  }
}

async function resolveInbox(scope) {
  const pending = await prisma.documentAccessRequest.findMany({
    where: { ...scope, classified: false, state: 'Pending' },
    orderBy: { created_at: 'asc' }, take: 20,
  });
  if (!pending.length) return;
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(pending.map(({ requester_id }) => requester_id))] }, active: true },
    select: principalSelect,
  });
  const byId = new Map(users.map((user) => [user.id, principalFromUser(user)]));
  for (const request of pending) {
    const requester = byId.get(request.requester_id);
    const terms = new Set(topicTerms(request.question).slice(0, 12));
    let documentId = null;
    if (requester && requester.org_id === scope.org_id && requester.workspace_id === scope.workspace_id && terms.size) {
      const access = documentAccessWhere(requester);
      const candidates = await prisma.document.findMany({
        where: {
          department: access.department,
          ...(access.department_id && { department_id: access.department_id }),
          status: 'Indexed',
          NOT: access,
          OR: [...terms].map((term) => ({ filename: { contains: term, mode: 'insensitive' } })),
        },
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        select: { id: true, filename: true },
        take: 60,
      });
      const relevant = candidates.map((candidate) => ({ id: candidate.id, score: relevantTitle(candidate, terms) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score);
      documentId = relevant[0]?.id || null;
    }
    await prisma.documentAccessRequest.updateMany({
      where: { ...scope, id: request.id, classified: false, state: 'Pending' },
      data: { classified: true, document_id: documentId },
    });
  }
}

function inboxWhere(user) {
  return {
    ...tenant(user), classified: true,
    OR: [
      { document: { ...documentAccessWhere(user), ...(!user.is_owner && { uploaded_by: user.user_id }) } },
      ...(user.is_owner ? [{ document_id: null }] : []),
    ],
  };
}

async function listInbox(req, res, next) {
  try {
    await resolveInbox(tenant(req.user));
    const requests = await prisma.documentAccessRequest.findMany({
      where: inboxWhere(req.user),
      orderBy: { created_at: 'desc' }, take: 60,
      select: {
        id: true, question: true, state: true, created_at: true,
        document: { select: { filename: true } },
      },
    });
    return res.set('Cache-Control', 'no-store').json({ requests });
  } catch (error) {
    return next(error);
  }
}

async function decide(req, res, next) {
  const { action } = req.body || {};
  if (typeof action !== 'string' || !Object.hasOwn(requestedTransition, action)) {
    return res.status(400).json({ error: 'Choose a valid access request decision' });
  }
  const nextState = requestedTransition[action];
  try {
    const outcome = await prisma.$transaction(async (db) => {
      const where = { ...inboxWhere(req.user), id: req.params.id, state: action === 'revoke' ? 'Approved' : 'Pending' };
      const item = await db.documentAccessRequest.findFirst({
        where,
        include: { document: { select: { id: true, access_version: true, department_id: true, status: true } } },
      });
      if (!item) return { status: 404, error: 'Request unavailable for this decision' };
      if (action === 'approve') {
        const account = await db.user.findUnique({ where: { id: item.requester_id }, select: principalSelect });
        if (!item.document || item.document.status !== 'Indexed' || !account?.active) {
          return { status: 409, error: 'The requester or document is no longer eligible' };
        }
        const requester = principalFromUser(account);
        const access = documentAccessWhere(requester);
        if (requester.org_id !== item.org_id || requester.workspace_id !== item.workspace_id ||
            !access.department_id?.in.includes(item.document.department_id) ||
            !requester.permissions.includes('documents:search') || requester.role_scope_review_required) {
          return { status: 409, error: 'The requester is outside the current document scope' };
        }
      }

      const changed = await db.documentAccessRequest.updateMany({
        where: { ...where, document_id: item.document_id },
        data: { state: nextState, decided_by: req.user.user_id, decided_at: new Date() },
      });
      if (!changed.count) return { status: 409, error: 'The request changed. Reload and try again.' };
      if (item.document && action !== 'deny') {
        const updated = await db.document.updateMany({
          where: { id: item.document.id, access_version: item.document.access_version,
            ...documentAccessWhere(req.user), ...(!req.user.is_owner && { uploaded_by: req.user.user_id }) },
          data: { access_version: { increment: 1 } },
        });
        if (!updated.count) throw Object.assign(new Error('Document access changed. Reload and try again.'), { status: 409 });
        await queueDocumentIndexOperation(db, { ...tenant(req.user), document_id: item.document.id }, 'Access');
      }
      await audit.write(db, req, action, { type: 'document_access_request', id: item.id }, { state: nextState });
      return { status: 200, state: nextState };
    });
    return res.status(outcome.status).json(outcome.error ? { error: outcome.error } : { state: outcome.state });
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ error: error.message });
    return next(error);
  }
}

module.exports = { requestAccess, listInbox, decide };
