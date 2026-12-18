const { PrismaClient } = require('@prisma/client');
const { randomUUID } = require('crypto');
const { logInternalError } = require('../utils/logging');
const { getAuthorizedDocumentIds } = require('../services/documentAuthorization');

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
    const conversations = await prisma.aiConversation.findMany({
      where: scope(req),
      orderBy: [{ updated_at: 'desc' }, { created_at: 'desc' }],
      select: { id: true, title: true, created_at: true, updated_at: true },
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
      data: { ...scope(req), title: title || 'New conversation' },
      select: { id: true, title: true, created_at: true, updated_at: true },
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

    const prefix = answers.slice(0, turnIndex).filter((answer) => answer.sql == null);
    const sourceIds = [...new Set(prefix.flatMap(({ sources }) =>
      Array.isArray(sources) ? sources.map((source) => source?.document_id).filter((id) => typeof id === 'string') : []
    ))];
    const authorizedIds = await getAuthorizedDocumentIds(prisma, req.user, sourceIds);
    if (sourceIds.some((id) => !authorizedIds.has(id))) {
      return res.status(409).json({ error: 'A previous turn uses a document you can no longer access' });
    }

    const copied = prefix.filter((answer) => {
      const sources = Array.isArray(answer.sources) ? answer.sources : [];
      return sources.length > 0 || answer.has_answer === false;
    });
    const conversation = await prisma.$transaction(async (tx) => {
      const created = await tx.aiConversation.create({
        data: {
          ...scope(req),
          title: `${parent.title.slice(0, 71)} (branch)`,
          parent_conversation_id: parent.id,
          branched_from_turn_id: turnId,
        },
        select: { id: true, title: true, created_at: true, updated_at: true, parent_conversation_id: true, branched_from_turn_id: true },
      });
      if (copied.length) {
        await tx.aiAnswerHistory.createMany({
          data: copied.map((answer) => ({
            request_id: randomUUID(),
            conversation_id: created.id,
            user_id: req.user.user_id,
            question: answer.question,
            answer: answer.answer,
            sources: answer.sources,
            model: answer.model,
            has_answer: answer.has_answer,
            org_id: req.user.org_id ?? null,
            workspace_id: req.user.workspace_id ?? null,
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

module.exports = { list, create, rename, remove, branch };
