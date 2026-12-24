const { maskPersonalText } = require('./piiMasking');
const { isSqlHistory } = require('./sqlSourceAuthorization');
const { workspaceChatIntent } = require('./workspaceConversation');

const RECAP_MODEL = 'conversation-recap';
const PAGE_SIZE = 100;
const WINDOW_BYTES = 7000;
const currentChat = '(?:(?:this|our|the) (?:(?:current|whole|entire) )?(?:chat|conversation|thread|discussion))';
const timeRange = '(?:so far|all along|up to now|until now|from the (?:start|beginning))';
const discussion = "(?:(?:what|everything(?: that)?) (?:have we|did we|we have|we've|we) " +
  '(?:(?:been )?(?:discuss(?:ed|ing)?|cover(?:ed|ing)?|talk(?:ed|ing)? about))' +
  `(?: ${timeRange})?(?: in ${currentChat})?)`;
const recapTarget = `(?:${currentChat}|${discussion})`;
const recapRequests = [
  new RegExp(`^(?:summari[sz]e|recap|catch me up on|catch me up with) ${recapTarget}$`),
  new RegExp('^(?:(?:give|get|show|send|write|provide) (?:me )?|what are )?(?:a |the )?' +
    '(?:(?:brief|quick|short|concise) )?(?:recap|summary|overview|description|rundown|(?:key )?takeaways|main points|highlights)' +
    ` (?:of|from|on) ${recapTarget}$`),
  new RegExp(`^(?:(?:give|get|tell|show) me )?${discussion}$`),
];
const endingTimeRange = new RegExp(` ${timeRange}$`);

function isConversationRecap(query) {
  const text = query.toLowerCase().replace(/\bwht\b/g, 'what').replace(/\bbried\b/g, 'brief').replace(/’/g, "'")
    .replace(/\bsummeri[sz]e\b/g, 'summarize')
    .replace(/\s+/g, ' ').trim().replace(/[,!.?]+$/, '').replace(/ please$/, '')
    .replace(/^(?:please |(?:can|could|would) (?:you|u) )+/, '').replace(endingTimeRange, '');
  return recapRequests.some((pattern) => pattern.test(text));
}

function contextFor(entry) {
  const context = entry.context_document_versions;
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null;
  const revisions = Object.entries(context);
  if (!revisions.every(([id, revision]) => id && Number.isInteger(revision) && revision > 0)) return null;
  if (!Array.isArray(entry.sources) || !entry.sources.every((source) =>
    typeof source?.document_id === 'string' && Object.hasOwn(context, source.document_id))) return null;
  return revisions;
}

async function buildConversationRecap(db, user, conversationId, authorizeDocuments, summarize, { mask, signal } = {}) {
  const { user_id, workspace_id, org_id } = user;
  const started = new Date();
  const used = new Map();
  const seen = new Set();
  const clean = (text) => (mask ? maskPersonalText(text) : text)?.replace(/[\s\p{Cc}]+/gu, ' ').trim() || '';
  let cursor;
  let previous = '';
  let messages = [];
  let bytes = 0;

  async function append(role, text) {
    // Split unusually long turns into adjacent fragments so their endings still reach the model.
    for (const fragment of text.match(/.{1,1400}/gu) || []) {
      const message = { role, text: fragment };
      const size = Buffer.byteLength(JSON.stringify(message)) + 1;
      if (messages.length && (bytes + size > WINDOW_BYTES || messages.length === 64)) {
        previous = await summarize({ messages, previous, final: false });
        messages = [];
        bytes = 0;
      }
      messages.push(message);
      bytes += size;
    }
  }

  for (;;) {
    signal?.throwIfAborted();
    const entries = await db.aiAnswerHistory.findMany({
      where: {
        conversation_id: conversationId, user_id, workspace_id, org_id,
        model: { not: RECAP_MODEL }, created_at: { lte: started },
      },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      take: PAGE_SIZE,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      select: {
        id: true, question: true, answer: true, has_answer: true, model: true, sql: true, sql_result: true,
        sources: true, context_document_versions: true, web_sources: true,
      },
    });
    const turns = entries.filter((entry) => !isSqlHistory(entry) && entry.question &&
      !workspaceChatIntent(entry.question) && !isConversationRecap(entry.question))
      .map((entry) => ({ entry, revisions: entry.has_answer && entry.model && entry.model !== 'system' && !entry.sql && !entry.web_sources?.length
        ? contextFor(entry) : null }));
    const ids = [...new Set(turns.flatMap(({ revisions }) => revisions?.map(([id]) => id) || []))];
    const active = ids.length ? await authorizeDocuments(user, ids, { requirePersonalData: !mask }) : [];
    const allowed = new Map(active.map(({ id, access_version }) => [id, access_version]));
    for (const { entry, revisions } of turns) {
      const question = clean(entry.question);
      if (!question) continue;
      const reply = revisions?.every(([id, version]) => allowed.get(id) === version)
        ? clean(entry.answer?.replace(/\[(?:S|SOURCE )?\d+\]/gi, '')) : '';
      const answer = reply === 'NOT_FOUND' ? '' : reply;
      const signature = JSON.stringify([question.toLowerCase(), answer]);
      if (seen.has(signature)) continue;
      seen.add(signature);
      await append('user', question);
      if (answer) {
        for (const [id, version] of revisions) if (!used.has(id)) used.set(id, version);
        await append('assistant', answer);
      }
    }
    if (entries.length < PAGE_SIZE) break;
    cursor = entries.at(-1).id;
  }

  return {
    answer: messages.length ? clean(await summarize({ messages, previous, final: true })) : 'There is no discussion to summarize yet.',
    contextVersions: Object.fromEntries(used),
  };
}

module.exports = { RECAP_MODEL, buildConversationRecap, isConversationRecap };
