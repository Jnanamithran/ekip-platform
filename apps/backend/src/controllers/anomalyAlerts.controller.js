const { PrismaClient } = require('@prisma/client');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();
const HOUR = 3_600_000;
const MINUTE = 60_000;
const POLICIES = {
  denied_retrieval: { label: 'Spike in retrieval denials', threshold: 10, next: 'Review access changes and denied retrieval events.' },
  repeated_probing: { label: 'Repeated requests without evidence', threshold: 12, next: 'Review recent search events for repeated restricted requests.' },
  off_hours_bulk: { label: 'Bulk searches outside business hours', threshold: 25, next: 'Confirm that the search activity was expected.' },
};

function summarize(events, now) {
  const groups = new Map();
  function count(kind, event) {
    const key = kind + ':' + event.actor_id;
    const group = groups.get(key) || {
      kind, actor_id: event.actor_id, actor_email: event.actor_email, count: 0,
      last_seen: event.created_at, event_ids: [],
    };
    group.count += 1;
    if (event.created_at > group.last_seen) group.last_seen = event.created_at;
    if (group.event_ids.length < 5) group.event_ids.push(event.id);
    groups.set(key, group);
  }
  const recent = now - 15 * MINUTE;
  const previousDenials = new Map();
  for (const event of events) {
    if (!event.actor_id) continue;
    if (event.action === 'retrieval.denied' && event.created_at.getTime() < recent) {
      previousDenials.set(event.actor_id, (previousDenials.get(event.actor_id) || 0) + 1);
      continue;
    }
    if (event.action === 'retrieval.denied') count('denied_retrieval', event);
    if (event.action !== 'search') continue;
    if (event.created_at.getTime() >= recent && event.metadata?.has_answer === false) count('repeated_probing', event);
    const hour = event.created_at.getUTCHours();
    const day = event.created_at.getUTCDay();
    if (hour < 8 || hour >= 18 || day === 0 || day === 6) count('off_hours_bulk', event);
  }
  return [...groups.values()].filter((group) => {
    if (group.count < POLICIES[group.kind].threshold) return false;
    if (group.kind !== 'denied_retrieval') return true;
    return group.count >= (previousDenials.get(group.actor_id) || 0) / 2;
  }).sort((a, b) => b.last_seen - a.last_seen).slice(0, 30).map((group) => ({
    ...group, label: POLICIES[group.kind].label, next: POLICIES[group.kind].next,
  }));
}

async function list(req, res) {
  if (!req.user.is_owner && req.user.role_scope === 'department') {
    return res.status(403).json({ error: 'Workspace audit access is required' });
  }
  try {
    const now = Date.now();
    const events = await prisma.auditLog.findMany({
      where: {
        org_id: req.user.org_id, workspace_id: req.user.workspace_id,
        action: { in: ['search', 'retrieval.denied'] }, created_at: { gte: new Date(now - HOUR) },
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 5000,
      select: { id: true, action: true, actor_id: true, actor_email: true, metadata: true, created_at: true },
    });
    return res.set('Cache-Control', 'private, no-store').json({ alerts: summarize(events, now) });
  } catch (error) {
    logInternalError('[admin] anomaly alerts failed', error);
    return res.status(500).json({ error: 'Could not load retrieval alerts' });
  }
}

module.exports = { list };
