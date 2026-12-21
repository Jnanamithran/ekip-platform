const shorthand = { u: 'you', r: 'are', hru: 'how are you', thx: 'thanks', tnx: 'thanks', whts: 'whats' };

function workspaceChatIntent(query) {
  const message = query.toLowerCase()
    .replace(/[’']/g, '').replace(/[,.!?]+/g, ' ')
    .replace(/\b(?:u|r|hru|thx|tnx|whts)\b/g, (word) => shorthand[word])
    .replace(/\s+/g, ' ').trim();
  if (/^(hi+|hai|hiya|hello|hey|yo|good (morning|afternoon|evening))$/.test(message)) return 'greeting';
  if (/^(?:(?:so|well|and|hey|hi+|hai|hello) )?(?:how are you(?: doing| today)?|how(?:s| is) it going|how you doing|whats up|sup)$/.test(message)) {
    return 'check_in';
  }
  if (/^(?:thanks|thank you)(?: a lot| so much)?$/.test(message)) return 'thanks';
  if (/^(?:got it|ok(?:ay)?)$/.test(message)) return 'acknowledgment';
  if (/^(help|how can you help(?: me)?|what can (?:you do|i ask(?: you)?)|what can you help (?:me )?with)$/.test(message)) return 'help';
  return null;
}

function workspaceChatReply(query, user) {
  switch (workspaceChatIntent(query)) {
    case 'greeting':
      return 'Hi! How can I help?';
    case 'check_in':
      return 'Thanks for asking! I’m here and ready to help.';
    case 'thanks':
      return 'You’re welcome!';
    case 'acknowledgment':
      return 'Sounds good.';
    case 'help': {
      const documents = user.is_owner || user.permissions?.includes('documents:search');
      const sql = user.is_owner || user.permissions?.includes('data:query');
      if (!documents) return 'I can answer questions about the SQL tables you can access.';
      const scope = sql ? 'your workspace documents and authorized SQL data' : 'the documents you can access';
      return `You can ask me about ${scope}, or ask me to summarize this chat.`;
    }
    default:
      return '';
  }
}

module.exports = { workspaceChatIntent, workspaceChatReply };
