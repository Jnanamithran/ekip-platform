const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { hasEffectivePermission } = require('../middleware/auth.middleware');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const models = ['default', 'fallback'];

function workspaceScope(user) {
  return { workspace: { id: user.workspace_id, org_id: user.org_id } };
}

function scopedSources(user) {
  return { where: { document: { ...documentAccessWhere(user), status: 'Indexed', index_version: { not: null } } } };
}

async function list(req, res) {
  const canManage = hasEffectivePermission(req.user, 'workspace:manage');
  try {
    const assistants = await prisma.teamAssistant.findMany({
      where: {
        ...workspaceScope(req.user),
        ...(!canManage && { sources: { some: scopedSources(req.user).where } }),
      },
      orderBy: { name: 'asc' },
      select: {
        id: true, name: true, model: true,
        ...(canManage && {
          instructions: true,
          _count: { select: { sources: true } },
          sources: { ...scopedSources(req.user), select: { document: { select: { id: true, filename: true } } } },
        }),
      },
    });
    return res.set('Cache-Control', 'no-store').json({
      can_manage: canManage,
      assistants: assistants.map(({ _count, sources, instructions, ...entry }) => ({
        ...entry,
        ...(sources && {
          documents: sources.map(({ document }) => document),
          can_edit: _count.sources === sources.length,
          ...(_count.sources === sources.length && { instructions }),
        }),
      })),
    });
  } catch (error) {
    logInternalError('[assistants] list failed', error);
    return res.status(500).json({ error: 'Could not load Team Assistants.' });
  }
}

async function save(req, res) {
  const { name, instructions, model, document_ids: ids } = req.body || {};
  const id = req.params.id;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 ||
      typeof instructions !== 'string' || !instructions.trim() || instructions.length > 1600 ||
      !models.includes(model) || !Array.isArray(ids) || !ids.length || ids.length > 30 ||
      ids.some((value) => typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) ||
      new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Provide a name, instructions, a supported model, and 1–30 indexed documents.' });
  }
  try {
    const result = await prisma.$transaction(async (db) => {
      const scope = scopedSources(req.user).where.document;
      const documents = await db.document.count({ where: { ...scope, id: { in: ids } } });
      if (documents !== ids.length) return { status: 400, error: 'Some selected documents are unavailable.' };
      if (id) {
        const existing = await db.teamAssistant.findFirst({
          where: { id, ...workspaceScope(req.user) },
          select: { id: true, sources: { select: { document: { select: { id: true } } } } },
        });
        if (!existing) return { status: 404, error: 'Assistant not found.' };
        const currentIds = existing.sources.map(({ document }) => document.id);
        if (await db.document.count({ where: { ...scope, id: { in: currentIds } } }) !== currentIds.length) {
          return { status: 409, error: 'The current document scope is unavailable for editing.' };
        }
      }
      const sources = { create: ids.map((document_id) => ({ document_id })) };
      const data = { name: name.trim(), instructions: instructions.trim(), model };
      if (id) await db.teamAssistantSource.deleteMany({ where: { assistant_id: id } });
      const assistant = id
        ? await db.teamAssistant.update({
          where: { id }, data: { ...data, sources }, select: { id: true },
        })
        : await db.teamAssistant.create({
          data: { ...data, workspace_id: req.user.workspace_id, sources }, select: { id: true },
        });
      return { status: id ? 200 : 201, assistant };
    }, { isolationLevel: 'Serializable' });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(result.status).json({ assistant: result.assistant });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'An assistant with this name already exists.' });
    if (error.code === 'P2034' || error.code === 'P2025') {
      return res.status(409).json({ error: 'The assistant or its sources changed. Reload and retry.' });
    }
    logInternalError('[assistants] save failed', error);
    return res.status(500).json({ error: 'Could not save the assistant.' });
  }
}

async function remove(req, res) {
  try {
    const { count } = await prisma.teamAssistant.deleteMany({
      where: { id: req.params.id, ...workspaceScope(req.user) },
    });
    return count ? res.sendStatus(204) : res.status(404).json({ error: 'Assistant not found.' });
  } catch (error) {
    logInternalError('[assistants] removal failed', error);
    return res.status(500).json({ error: 'Could not delete assistant.' });
  }
}

async function resolveForAsk(db, user, id) {
  return db.teamAssistant.findFirst({
    where: { id, ...workspaceScope(user) },
    select: { instructions: true, model: true, sources: { ...scopedSources(user), select: { document_id: true } } },
  });
}

module.exports = { list, save, remove, resolveForAsk };
