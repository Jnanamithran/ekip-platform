const VIEW_PERSONAL_DATA = 'documents:view_pii';

function canViewPersonalData(user) {
  return Boolean(user?.is_owner || user?.permissions?.includes(VIEW_PERSONAL_DATA));
}

const email = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const ssn = /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g;
const formattedPhone = /(?<!\w)(?:\+?\d{1,3}[- .])?(?:\(\d{3}\)|\d{3})[- .]\d{3}[- .]\d{4}(?!\w)/g;
const cardOrAadhaar = /\b\d{4}[- ]\d{4}[- ]\d{4}(?:[- ]\d{4})?\b/g;
const labeledId = /\b((?:passport(?: (?:no|number))?|aadhaar(?: (?:no|number))?|national id|bank account(?: (?:no|number))?|phone(?: (?:no|number))?|mobile(?: (?:no|number))?)\s*[:#=]\s*)([\p{L}\d][\p{L}\d -]{4,26}\d)\b/giu;
const terms = (process.env.EKIP_PII_TERMS || '').split('|').map((term) => term.trim()).filter(Boolean)
  .slice(0, 100).sort((left, right) => right.length - left.length);
const custom = terms.length ? new RegExp(
  '(?<![\\p{L}\\p{N}])(?:' + terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') +
  ')(?![\\p{L}\\p{N}])', 'giu'
) : null;

function maskPersonalText(text) {
  if (typeof text !== 'string') return text;
  const masked = text.replace(email, '[redacted email]')
    .replace(ssn, '[redacted ID]')
    .replace(formattedPhone, '[redacted phone]')
    .replace(cardOrAadhaar, '[redacted ID]')
    .replace(labeledId, '$1[redacted]');
  return custom ? masked.replace(custom, '[redacted]') : masked;
}

const textFields = new Set([
  'answer', 'answer_summary', 'chunk_text', 'content', 'context', 'correction', 'detail', 'error', 'excerpt',
  'expected_answer', 'filename', 'left_quote', 'message', 'name', 'owner', 'prompt', 'query', 'question', 'quote',
  'right_quote', 'section_title', 'sheet_name', 'sql', 'summary', 'text', 'title', 'topic',
  'unsupported_sentences', 'value', 'warning',
]);

function maskPersonalPayload(value, field) {
  if (typeof value === 'string') return textFields.has(field) || field == null ? maskPersonalText(value) : value;
  if (Array.isArray(value)) return value.map((entry) => maskPersonalPayload(entry, field));
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, maskPersonalPayload(entry, key)]));
}

function protectDocumentResponses(req, res, next) {
  const json = res.json;
  res.json = function protectedJson(payload) {
    return json.call(this, req.user && !canViewPersonalData(req.user) ? maskPersonalPayload(payload) : payload);
  };
  next();
}

module.exports = { VIEW_PERSONAL_DATA, canViewPersonalData, maskPersonalText, maskPersonalPayload, protectDocumentResponses };
