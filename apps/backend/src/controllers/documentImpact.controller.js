const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();

async function read(req, res) {
  const { user_id, org_id, workspace_id } = req.user;
  const access = documentAccessWhere(req.user);
  try {
    const subject = await prisma.document.findFirst({
      where: { ...access, id: req.params.id },
      select: {
        id: true, version_number: true,
        versions: {
          orderBy: { number: 'desc' }, take: 1,
          select: { published_at: true, supersedes: { select: { document_id: true } } },
        },
      },
    });
    if (!subject) return res.status(404).json({ error: 'Document not found' });

    const predecessor = subject.versions[0]?.supersedes?.document_id;
    const previous = predecessor && await prisma.document.findFirst({
      where: { ...access, id: predecessor }, select: { id: true },
    });
    const targets = [...new Set([subject.id, previous?.id].filter(Boolean))];
    const assistants = await prisma.teamAssistant.findMany({
      where: {
        workspace: { id: workspace_id, org_id },
        sources: { some: { document_id: { in: targets }, document: access } },
      },
      orderBy: { name: 'asc' },
      take: 30,
      select: { id: true, name: true },
    });
    const scoped = { org_id, workspace_id };
    const entries = await prisma.aiAnswerHistory.findMany({
      where: {
        ...scoped, sql: null, AND: [
          {
            OR: [
              { user_id },
              { conversation: { shares: { some: { ...scoped, viewer_user_id: user_id } } } },
            ],
          },
          { OR: targets.map((id) => ({ sources: { array_contains: [{ document_id: id }] } })) },
        ],
      },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: { id: true, conversation_id: true, question: true, created_at: true, sources: true },
    });

    const sourceIds = [...new Set(entries.flatMap(({ sources }) => Array.isArray(sources)
      ? sources.map((source) => source?.document_id).filter((id) => typeof id === 'string') : []
    ))];
    const documents = sourceIds.length ? await prisma.document.findMany({
      where: { ...access, id: { in: sourceIds } },
      select: { id: true, filename: true, file_type: true, version_number: true },
    }) : [];
    const byId = new Map(documents.map((doc) => [doc.id, doc]));
    const related = new Map();
    const answers = [];
    for (const entry of entries) {
      if (!Array.isArray(entry.sources) || entry.sources.some((source) => !byId.has(source?.document_id))) continue;
      const matched = entry.sources.filter((source) => targets.includes(source.document_id));
      if (!matched.length) continue;
      const older = matched.some((source) => source.document_id !== subject.id ||
        (Number.isInteger(source.version_number) && source.version_number < subject.version_number));
      const unknown = matched.some((source) => !Number.isInteger(source.version_number));
      answers.push({
        id: entry.id, conversation_id: entry.conversation_id, question: entry.question, created_at: entry.created_at,
        state: older ? 'older_edition' : unknown ? 'unknown_edition' : 'current_edition',
      });
      for (const id of new Set(entry.sources.map((source) => source.document_id))) {
        if (!targets.includes(id)) related.set(id, (related.get(id) || 0) + 1);
      }
    }
    return res.set('Cache-Control', 'no-store').json({
      edition: subject.version_number,
      published_at: subject.versions[0]?.published_at || null,
      assistants,
      answers: answers.sort((a, b) => Number(b.state === 'older_edition') - Number(a.state === 'older_edition')).slice(0, 30),
      related: [...related].sort((a, b) => b[1] - a[1]).slice(0, 20)
        .map(([id, co_citations]) => ({ ...byId.get(id), co_citations })),
    });
  } catch (error) {
    logInternalError('[impact] could not resolve document citations', error);
    return res.status(500).json({ error: 'Could not load document impact' });
  }
}

module.exports = { read };
