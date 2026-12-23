const { PrismaClient } = require('@prisma/client');
const { hasEffectivePermission } = require('../middleware/auth.middleware');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();

function workspaceScope(req) {
  return { org_id: req.user.org_id, workspace_id: req.user.workspace_id };
}

function canManageTeamPrompts(user) {
  return hasEffectivePermission(user, 'prompts:manage_team') || hasEffectivePermission(user, 'workspace:manage');
}

function validPrompt(name, content) {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 100 &&
    typeof content === 'string' && content.trim().length > 0 && content.length <= 4000;
}

async function list(req, res) {
  if (!req.user.org_id || !req.user.workspace_id) return res.status(403).json({ error: 'Workspace is required' });
  try {
    const prompts = await prisma.savedPrompt.findMany({
      where: {
        ...workspaceScope(req),
        OR: [{ is_team: true }, { is_team: false, user_id: req.user.user_id }],
      },
      orderBy: [{ is_team: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, content: true, is_team: true, user_id: true, updated_at: true },
    });
    return res.json({ prompts: prompts.map(({ user_id, ...prompt }) => ({
      ...prompt,
      can_manage: prompt.is_team ? canManageTeamPrompts(req.user) : user_id === req.user.user_id,
    })) });
  } catch (err) {
    logInternalError('[prompts] list failed', err);
    return res.status(500).json({ error: 'Could not load saved prompts' });
  }
}

async function create(req, res) {
  const { name, content, is_team: isTeam = false } = req.body || {};
  if (!validPrompt(name, content) || typeof isTeam !== 'boolean') {
    return res.status(400).json({ error: 'Provide a prompt name and content within the allowed limits' });
  }
  if (!req.user.org_id || !req.user.workspace_id) return res.status(403).json({ error: 'Workspace is required' });
  if (isTeam && !canManageTeamPrompts(req.user)) return res.status(403).json({ error: 'Team prompt management permission is required for team prompts' });
  try {
    const prompt = await prisma.savedPrompt.create({
      data: {
        ...workspaceScope(req),
        user_id: req.user.user_id,
        name: name.trim(),
        content: content.trim(),
        is_team: isTeam,
      },
      select: { id: true, name: true, content: true, is_team: true, updated_at: true },
    });
    return res.status(201).json({ prompt, can_manage: true });
  } catch (err) {
    logInternalError('[prompts] create failed', err);
    return res.status(500).json({ error: 'Could not save prompt' });
  }
}

async function update(req, res) {
  const { name, content } = req.body || {};
  if (!validPrompt(name, content)) return res.status(400).json({ error: 'Provide a prompt name and content within the allowed limits' });
  try {
    const prompt = await prisma.savedPrompt.findFirst({
      where: { id: req.params.id, ...workspaceScope(req) },
      select: { id: true, user_id: true, is_team: true },
    });
    if (!prompt) return res.status(404).json({ error: 'Prompt not found' });
    if (prompt.is_team ? !canManageTeamPrompts(req.user) : prompt.user_id !== req.user.user_id) {
      return res.status(403).json({ error: 'You cannot edit this prompt' });
    }
    const updated = await prisma.savedPrompt.update({
      where: { id: prompt.id },
      data: { name: name.trim(), content: content.trim() },
      select: { id: true, name: true, content: true, is_team: true, updated_at: true },
    });
    return res.json({ prompt: updated });
  } catch (err) {
    logInternalError('[prompts] update failed', err);
    return res.status(500).json({ error: 'Could not update prompt' });
  }
}

async function remove(req, res) {
  try {
    const prompt = await prisma.savedPrompt.findFirst({
      where: { id: req.params.id, ...workspaceScope(req) },
      select: { id: true, user_id: true, is_team: true },
    });
    if (!prompt) return res.status(404).json({ error: 'Prompt not found' });
    if (prompt.is_team ? !canManageTeamPrompts(req.user) : prompt.user_id !== req.user.user_id) {
      return res.status(403).json({ error: 'You cannot delete this prompt' });
    }
    await prisma.savedPrompt.delete({ where: { id: prompt.id } });
    return res.json({ deleted: true });
  } catch (err) {
    logInternalError('[prompts] delete failed', err);
    return res.status(500).json({ error: 'Could not delete prompt' });
  }
}

module.exports = { list, create, update, remove };
