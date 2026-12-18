const { PrismaClient } = require('@prisma/client');
const { logInternalError } = require('../utils/logging');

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

module.exports = { list, create, rename, remove };
