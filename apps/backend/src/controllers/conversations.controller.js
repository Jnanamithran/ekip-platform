const { PrismaClient } = require('@prisma/client');
const { randomUUID } = require('crypto');
const { logInternalError } = require('../utils/logging');
const { getAuthorizedDocumentIds, getAuthorizedDocumentAccess } = require('../services/documentAuthorization');
const { canViewPersonalData } = require('../services/piiMasking');

const { isSqlHistory } = require('../services/sqlSourceAuthorization');

const prisma = new PrismaClient();

function scope(req) {
  return {
    user_id: req.user.user_id,
    org_id: req.user.org_id ?? null,
    workspace_id: req.user.workspace_id ?? null,
  };
}

async function list(req, res) {
  try {
    const queryScope = typeof req.query.scope === 'string' ? req.query.scope : '';
    const assistantId = typeof req.query.assistant_id === 'string' ? req.query.assistant_id.trim() : '';
    const where = {
      ...scope(req),
      answers: { some: {} },
      ...(assistantId
        ? { assistant_id: assistantId }
        : queryScope === 'general'
          ? { assistant_id: null }
          : {}),
    };
    const conversations = await prisma.aiConversation.findMany({
      where,
      orderBy: [{ updated_at: 'desc' }, { created_at: 'desc' }],
      select: {
        id: true, title: true, created_at: true, updated_at: true, project_id: true, assistant_id: true, pinned: true,
        assistant: { select: { id: true, name: true } },
        _count: { select: { answers: true } },
      },
    });
    return res.json({ conversations });
  } catch (err) {
    logInternalError('[ai] conversation list failed', err);
    return res.status(500).json({ error: 'Failed to load conversations' });
  }
}

async function create(req, res) {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (title.length > 80) return res.status(400).json({ error: 'Conversation title is too long' });
  try {
    const conversation = await prisma.aiConversation.create({
      data: { ...scope(req), title: title || 'New Chat' },
      select: {
        id: true, title: true, created_at: true, updated_at: true,
        _count: { select: { answers: true } },
      },
    });
    return res.status(201).json({ conversation });
  } catch (err) {
    logInternalError('[ai] conversation create failed', err);
    return res.status(500).json({ error: 'Failed to create conversation' });
  }
}

async function rename(req, res) {
  const title = req.body?.title;
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 80) {
    return res.status(400).json({ error: 'A conversation title of 1 to 80 characters is required' });
  }
  try {
    const result = await prisma.aiConversation.updateMany({
      where: { id: req.params.id, ...scope(req) },
      data: { title: title.trim(), updated_at: new Date() },
    });
    return result.count ? res.json({ title: title.trim() })
      : res.status(404).json({ error: 'Conversation not found' });
  } catch (err) {
    logInternalError('[ai] conversation rename failed', err);
    return res.status(500).json({ error: 'Failed to rename conversation' });
  }
}

async function remove(req, res) {
  try {
    const result = await prisma.aiConversation.deleteMany({
      where: { id: req.params.id, ...scope(req) },
    });
    return result.count ? res.json({ deleted: true })
      : res.status(404).json({ error: 'Conversation not found' });
  } catch (err) {
    logInternalError('[ai] conversation delete failed', err);
    return res.status(500).json({ error: 'Failed to delete conversation' });
  }
}

async function branch(req, res) {
  const turnId = req.body?.turn_id;
  if (typeof turnId !== 'string' || !/^[\w-]{1,100}$/.test(turnId)) {
    return res.status(400).json({ error: 'A valid turn_id is required' });
  }
  try {
    const parent = await prisma.aiConversation.findFirst({
      where: { id: req.params.id, ...scope(req) },
      include: { answers: { orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100 } },
    });
    if (!parent) return res.status(404).json({ error: 'Conversation not found' });
    const answers = parent.answers.reverse();
    const turnIndex = answers.findIndex(({ id }) => id === turnId);
    if (turnIndex < 0) return res.status(404).json({ error: 'Turn not found in this conversation' });

    const prefix = answers.slice(0, turnIndex).filter((answer) => !isSqlHistory(answer));
    const sourceIds = [...new Set(prefix.flatMap(({ sources }) =>
      Array.isArray(sources) ? sources.map((source) => source?.document_id).filter((id) => typeof id === 'string') : []
    ))];
    const authorizedIds = await getAuthorizedDocumentIds(prisma, req.user, sourceIds);
    const contextIds = [...new Set(prefix.flatMap((answer) => Object.keys(answer.context_document_versions || {})))];
    const revisions = contextIds.length
      ? new Map((await getAuthorizedDocumentAccess(prisma, req.user, contextIds)).map(({ id, access_version }) => [id, access_version]))
      : new Map();
    if (sourceIds.some((id) => !authorizedIds.has(id)) || prefix.some((answer) =>
      Object.entries(answer.context_document_versions || {}).some(([id, version]) => revisions.get(id) !== version))) {
      return res.status(409).json({ error: 'A previous turn uses a document you can no longer access' });
    }

    const conversation = await prisma.$transaction(async (tx) => {
      const created = await tx.aiConversation.create({
        data: {
          ...scope(req),
          title: `${parent.title.slice(0, 71)} (branch)`,
          parent_conversation_id: parent.id,
          branched_from_turn_id: turnId,
          ...(parent.project_id && { project_id: parent.project_id }),
        },
        select: { id: true, title: true, created_at: true, updated_at: true, parent_conversation_id: true, branched_from_turn_id: true },
      });
      if (prefix.length) {
        await tx.aiAnswerHistory.createMany({
          data: prefix.map((answer) => ({
            request_id: randomUUID(),
            conversation_id: created.id,
            user_id: req.user.user_id,
            question: answer.question,
            answer: answer.answer,
            sources: answer.sources,
            unsupported_sentences: answer.unsupported_sentences || [],
            ...(answer.context_document_versions && { context_document_versions: answer.context_document_versions }),
            ...(answer.web_sources && { web_sources: answer.web_sources }),
            model: answer.model,
            has_answer: answer.has_answer,
            org_id: req.user.org_id ?? null,
            workspace_id: req.user.workspace_id ?? null,
            query_role_id: answer.query_role_id,
            query_department_id: answer.query_department_id,
            created_at: answer.created_at,
          })),
        });
      }
      return created;
    });
    return res.status(201).json({ conversation });
  } catch (err) {
    logInternalError('[ai] conversation branch failed', err);
    return res.status(500).json({ error: 'Could not branch this conversation' });
  }
}


async function share(req, res) {
  const viewerEmail = req.body?.viewer_email;
  if (typeof viewerEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(viewerEmail.trim()) || viewerEmail.trim().toLowerCase() === req.user.email) {
    return res.status(400).json({ error: 'A different workspace member email is required' });
  }
  try {
    const conversation = await prisma.aiConversation.findFirst({ where: { id: req.params.id, ...scope(req) } });
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
    const viewer = await prisma.user.findFirst({
      where: {
        email: viewerEmail.trim().toLowerCase(),
        active: true,
        department: { workspace_id: req.user.workspace_id },
        role: { org_id: req.user.org_id },
      },
      select: { id: true },
    });
    if (!viewer) return res.status(404).json({ error: 'Workspace member not found' });
    const shared = await prisma.aiConversationShare.upsert({
      where: { conversation_id_viewer_user_id: { conversation_id: conversation.id, viewer_user_id: viewer.id } },
      create: {
        conversation_id: conversation.id,
        owner_user_id: req.user.user_id,
        viewer_user_id: viewer.id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
      },
      update: { owner_user_id: req.user.user_id, org_id: req.user.org_id, workspace_id: req.user.workspace_id },
      select: { id: true, viewer_user_id: true, created_at: true },
    });
    return res.status(201).json({ share: shared });
  } catch (err) {
    logInternalError('[ai] conversation share failed', err);
    return res.status(500).json({ error: 'Could not share conversation' });
  }
}

async function unshare(req, res) {
  try {
    const result = await prisma.aiConversationShare.deleteMany({
      where: { conversation_id: req.params.id, viewer_user_id: req.params.viewerId, owner_user_id: req.user.user_id },
    });
    return result.count ? res.json({ revoked: true }) : res.status(404).json({ error: 'Share not found' });
  } catch (err) {
    logInternalError('[ai] conversation share revoke failed', err);
    return res.status(500).json({ error: 'Could not revoke conversation share' });
  }
}

async function sharedList(req, res) {
  try {
    const shares = await prisma.aiConversationShare.findMany({
      where: { viewer_user_id: req.user.user_id, org_id: req.user.org_id, workspace_id: req.user.workspace_id },
      select: { conversation: { select: { id: true, title: true, updated_at: true } } },
      orderBy: { created_at: 'desc' },
    });
    return res.json({ conversations: shares.map(({ conversation }) => conversation) });
  } catch (err) {
    logInternalError('[ai] shared conversation list failed', err);
    return res.status(500).json({ error: 'Could not load shared conversations' });
  }
}

async function sharedRead(req, res) {
  try {
    const share = await prisma.aiConversationShare.findFirst({
      where: {
        conversation_id: req.params.id,
        viewer_user_id: req.user.user_id,
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
      },
      include: { conversation: { include: { answers: { orderBy: { created_at: 'asc' } } } } },
    });
    if (!share) return res.status(404).json({ error: 'Shared conversation not found' });

    const entries = share.conversation.answers;
    const documentIds = entries.flatMap((entry) => [
      ...Object.keys(entry.context_document_versions || {}),
      ...(Array.isArray(entry.sources) ? entry.sources.map((source) => source?.document_id) : []),
    ]);
    const documents = await getAuthorizedDocumentAccess(prisma, req.user, documentIds);
    const authorized = new Map(documents.map(({ id, access_version }) => [id, access_version]));
    const turns = entries.map((entry) => {
      const sources = Array.isArray(entry.sources) ? entry.sources : [];
      const safe = sources.length > 0 && Object.entries(entry.context_document_versions || {}).every(([id, revision]) =>
        authorized.get(id) === revision) && sources.every((source) =>
        typeof source?.document_id === 'string' && authorized.has(source.document_id)
      );
      return safe
        ? { id: entry.id, query: entry.question, answer: entry.answer,
            sources: canViewPersonalData(req.user) ? sources : sources.map((source) => ({ ...source, pii_masked: true })),
            ...(entry.unsupported_sentences?.length && { unsupported_sentences: entry.unsupported_sentences }),
            model: entry.model, has_answer: entry.has_answer }
        : { id: entry.id, withheld: true };
    });
    return res.json({ conversation: { id: share.conversation.id, title: share.conversation.title }, turns });
  } catch (err) {
    logInternalError('[ai] shared conversation read failed', err);
    return res.status(500).json({ error: 'Could not load shared conversation' });
  }
}

module.exports = { list, create, rename, remove, branch, share, unshare, sharedList, sharedRead };
