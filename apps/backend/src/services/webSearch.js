const axios = require('axios');
const { encryptToken, decryptToken } = require('../utils/integrationSecurity');
const { maskPersonalText } = require('./piiMasking');
const { offline } = require('./modelRegistry');

const providers = ['NONE', 'PROVIDER_NATIVE', 'TAVILY', 'SEARXNG', 'BRAVE', 'EXA'];
const native = ['OPENAI', 'GEMINI', 'ANTHROPIC'];
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const policyReason = 'Web Search is disabled for this workspace or role.';
const providerReason = 'Web Search is disabled. Connect an external API model or search provider in Admin → Models.';

function searchOrigin(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const approved = String(process.env.EKIP_SEARCH_ORIGINS || '').split(',').map((entry) => entry.trim());
    if (!approved.includes(url.origin) || !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        /^(169\.254\.|100\.100\.100\.200$|metadata\.google\.internal$)/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

function validateSearchConfig(body, prior) {
  const { is_enabled, provider, allowed_role_ids = [], safe_domains = [], blocked_domains = [], base_url, api_key } = body || {};
  if (typeof is_enabled !== 'boolean' || !providers.includes(provider) ||
      !Array.isArray(allowed_role_ids) || allowed_role_ids.length > 100 ||
      allowed_role_ids.some((id) => typeof id !== 'string') ||
      new Set(allowed_role_ids).size !== allowed_role_ids.length ||
      [safe_domains, blocked_domains].some((values) => !Array.isArray(values) || values.length > 50 ||
        values.some((entry) => typeof entry !== 'string' || entry.length > 253 || !hostPattern.test(entry))) ||
      (api_key != null && (typeof api_key !== 'string' || api_key.length > 4096 || /\p{Cc}/u.test(api_key)))) return null;
  const origin = provider === 'SEARXNG' ? searchOrigin(base_url) : null;
  if (provider === 'SEARXNG' && !origin) return null;
  const credential = api_key === undefined
    ? (prior?.provider === provider && prior?.base_url === origin ? prior.api_key_encrypted : null)
    : (api_key?.trim() ? encryptToken(api_key.trim()) : null);
  if (is_enabled && ['TAVILY', 'BRAVE', 'EXA'].includes(provider) && !credential) return null;
  return { is_enabled, provider, base_url: origin, api_key_encrypted: credential, allowed_role_ids,
    safe_domains: safe_domains.map((s) => s.toLowerCase()), blocked_domains: blocked_domains.map((s) => s.toLowerCase()),
    send_only_sanitized_query: true };
}

function publicSearchConfig(row) {
  if (!row) return { is_enabled: false, provider: 'NONE', allowed_role_ids: [], safe_domains: [], blocked_domains: [] };
  const { api_key_encrypted, ...safe } = row;
  return { ...safe, hasApiKey: Boolean(api_key_encrypted) };
}

function searchCapability(config, user, selected) {
  if (!config) return { enabled: false, reason: providerReason };
  if (offline() || !config.is_enabled || (!user.is_owner && !config.allowed_role_ids.includes(user.role_id))) {
    return { enabled: false, reason: policyReason };
  }
  const engine = ['TAVILY', 'BRAVE', 'EXA'].includes(config.provider) ? Boolean(config.api_key_encrypted)
    : config.provider === 'SEARXNG' && Boolean(searchOrigin(config.base_url));
  const model = selected?.external && native.includes(selected.wire?.type ?? selected.providerType);
  return { enabled: Boolean(engine || model), reason: engine || model ? null : providerReason };
}

function sanitizeQuery(value) {
  return maskPersonalText(value).replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b(?:\+?\d[\d ().-]{6,}\d)\b/g, ' ')
    .replace(/\[redacted[^\]]*\]/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function cleanResults(rows, config) {
  const matches = (host, domains) => domains.some((domain) => host === domain || host.endsWith('.' + domain));
  const results = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.url !== 'string' || row.url.length > 2048) continue;
    try {
      const url = new URL(row.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          !hostPattern.test(url.hostname) || matches(url.hostname, config.blocked_domains) ||
          (config.safe_domains.length && !matches(url.hostname, config.safe_domains)) || seen.has(url.href)) continue;
      results.push({ url: url.href, title: String(row.title || url.hostname).slice(0, 200),
        excerpt: maskPersonalText(String(row.excerpt || '')).slice(0, 600) });
      seen.add(url.href);
      if (results.length === 5) break;
    } catch { continue; }
  }
  return results;
}

async function nativeSearch(http, selected, query, config) {
  const { type, api_key, model_id } = selected.wire;
  if (type === 'OPENAI') {
    const { data } = await http.post('https://api.openai.com/v1/responses', {
      model: model_id, input: query, store: false, max_output_tokens: 500,
      tools: [{ type: 'web_search', ...(config.safe_domains.length && {
        filters: { allowed_domains: config.safe_domains.slice(0, 20) },
      }) }],
    }, { headers: { Authorization: 'Bearer ' + api_key } });
    return (data.output || []).flatMap(({ content = [] }) => content.flatMap(({ text, annotations = [] }) =>
      annotations.filter(({ type: tag }) => tag === 'url_citation').map((entry) => ({ ...entry, excerpt: text }))));
  }
  if (type === 'ANTHROPIC') {
    const { data } = await http.post('https://api.anthropic.com/v1/messages', {
      model: model_id, messages: [{ role: 'user', content: query }], max_tokens: 500,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1,
        ...(config.safe_domains.length && { allowed_domains: config.safe_domains }),
        ...(config.blocked_domains.length && { blocked_domains: config.blocked_domains }) }],
    }, { headers: { 'x-api-key': api_key, 'anthropic-version': '2023-06-01' } });
    return (data.content || []).flatMap(({ text, citations = [] }) =>
      citations.map((entry) => ({ ...entry, excerpt: entry.cited_text || text })));
  }
  const { data } = await http.post('https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model_id.replace(/^models\//, '')) + ':generateContent', {
    contents: [{ parts: [{ text: query }] }], tools: [{ google_search: {} }],
    generationConfig: { maxOutputTokens: 500 },
  }, { headers: { 'x-goog-api-key': api_key } });
  const candidate = data.candidates?.[0];
  return (candidate?.groundingMetadata?.groundingChunks || []).map(({ web }) =>
    ({ url: web?.uri, title: web?.title, excerpt: candidate?.content?.parts?.map((part) => part.text).join(' ') }));
}

async function searchWeb(config, selected, question, signal) {
  const query = sanitizeQuery(question);
  if (!query) return [];
  const http = axios.create({ timeout: 18000, maxRedirects: 0, maxContentLength: 1024 * 1024, signal });
  const key = config.api_key_encrypted ? decryptToken(config.api_key_encrypted) : null;
  let rows;
  if (config.provider === 'TAVILY') {
    const { data } = await http.post('https://api.tavily.com/search', {
      query, max_results: 5, include_domains: config.safe_domains, exclude_domains: config.blocked_domains,
    }, { headers: { Authorization: 'Bearer ' + key } });
    rows = (data.results || []).map((row) => ({ ...row, excerpt: row.content }));
  } else if (config.provider === 'BRAVE') {
    const { data } = await http.get('https://api.search.brave.com/res/v1/web/search', {
      params: { q: query, count: 8 }, headers: { 'X-Subscription-Token': key },
    });
    rows = (data.web?.results || []).map((row) => ({ ...row, excerpt: row.description }));
  } else if (config.provider === 'EXA') {
    const { data } = await http.post('https://api.exa.ai/search', {
      query, numResults: 5, contents: { highlights: { maxCharacters: 600 } },
      includeDomains: config.safe_domains, excludeDomains: config.blocked_domains,
    }, { headers: { 'x-api-key': key } });
    rows = (data.results || []).map((row) => ({ ...row, excerpt: row.highlights?.join(' ') }));
  } else if (config.provider === 'SEARXNG') {
    const origin = searchOrigin(config.base_url);
    if (!origin) throw new Error('Search endpoint is outside the deployment allowlist');
    const { data } = await http.get(origin + '/search', { params: { q: query, format: 'json' } });
    rows = (data.results || []).map((row) => ({ ...row, excerpt: row.content }));
  } else {
    rows = await nativeSearch(http, selected, query, config);
  }
  return cleanResults(rows, config);
}

module.exports = { validateSearchConfig, publicSearchConfig, searchCapability, searchWeb, sanitizeQuery };
