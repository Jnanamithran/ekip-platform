const { logInternalError } = require('../utils/logging');
const { canViewPersonalData, maskPersonalPayload } = require('../services/piiMasking');
const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { documentAccessWhere } = require('../services/documentAuthorization');
const { principalSelect, principalFromUser } = require('../services/userPrincipal');
const { belowRoleWhere, belowUser, currentPrincipal } = require('../services/roleHierarchy');
const { SIMULATE_ROLES, SIMULATE_USERS } = require('../utils/permissions');
const {
  SEARCH_PERMISSION, departmentWhere, roleOptions, resolveRole, toRbac, validId, validRoleSelection,
} = require('../services/adminRetrievalScope');

const prisma = new PrismaClient();
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const DOCUMENTS_PER_PAGE = 25;
const USER_OPTIONS_LIMIT = 50;
const MAX_CANDIDATES = 40;
const MAX_CHUNKS = 12;

function can(user, permission) {
  return user.is_owner || user.permissions.includes(permission);
}

function usersWhere(caller) {
  return {
    department: departmentWhere(caller),
    role: belowRoleWhere(caller),
    ...(!caller.is_owner && { owned_organization: { is: null } }),
  };
}

async function options(req, res) {
  const canSimulateUsers = can(req.user, SIMULATE_USERS);
  const canSimulateRoles = can(req.user, SIMULATE_ROLES);
  const search = typeof req.query.user_query === 'string' ? req.query.user_query.trim().slice(0, 128) : '';
  try {
    const [roleList, users] = await Promise.all([
      canSimulateRoles ? roleOptions(prisma, req.user, { searchOnly: false }) : { roles: [], departments: [] },
      canSimulateUsers ? prisma.user.findMany({
        where: { ...usersWhere(req.user), ...(search && { email: { contains: search, mode: 'insensitive' } }) },
        select: { id: true, email: true, active: true }, orderBy: [{ email: 'asc' }, { id: 'asc' }],
        take: USER_OPTIONS_LIMIT + 1,
      }) : [],
    ]);
    return res.set('Cache-Control', 'no-store').json({
      ...roleList, users: users.slice(0, USER_OPTIONS_LIMIT), users_more: users.length > USER_OPTIONS_LIMIT,
      can_simulate_users: canSimulateUsers, can_simulate_roles: canSimulateRoles,
    });
  } catch (error) {
    logInternalError('[permission-simulator] options failed', error);
    return res.status(500).json({ error: 'Could not load simulator options' });
  }
}

async function subject(db, caller, selection) {
  if (selection.kind === 'role') {
    if (!can(caller, SIMULATE_ROLES)) return null;
    const role = await resolveRole(db, caller, selection, { searchOnly: false });
    return role && { principal: role, label: role.role, active: true };
  }
  if (!can(caller, SIMULATE_USERS)) return null;
  const member = await db.user.findFirst({
    where: { id: selection.user_id, ...usersWhere(caller) }, select: principalSelect,
  });
  if (!member) return null;
  const principal = principalFromUser(member);
  if (!belowUser(caller, principal)) return null;
  return { principal, label: member.email, active: member.active };
}

function searchBlock(selected) {
  if (!selected.active) return 'The selected account is inactive.';
  if (!selected.principal.is_owner && selected.principal.role_scope_review_required) {
    return 'The selected role requires Owner review.';
  }
  if (!can(selected.principal, SEARCH_PERMISSION)) return 'The selected role lacks document search permission.';
  return null;
}

function stableScope(user) {
  const rbac = toRbac(user);
  return JSON.stringify({ ...rbac, department_ids: [...rbac.department_ids].sort() });
}

function indexed(doc) {
  return ['Indexed', 'Processing'].includes(doc.status) && doc.chunk_count > 0;
}

function exclusion(doc, block, targetDepartments, granted) {
  if (block) return block;
  if (targetDepartments && !targetDepartments.includes(doc.department_id)) {
    return 'The selected subject has no access to this department.';
  }
  if (!granted.has(doc.id)) return 'The document or inherited folder permissions omit the selected role.';
  if (!indexed(doc)) return 'This document has no indexed text chunks.';
  return null;
}

function validCandidate(row) {
  return validId(row?.document_id) && validId(row.chunk_id) && Number.isInteger(row.page_num) &&
    (row.sheet_name == null || typeof row.sheet_name === 'string') &&
    typeof row.text === 'string' && Number.isFinite(row.score);
}

async function retrieve(query, selected, caller, token) {
  const { data } = await axios.post(`${AI_SERVICE_URL}/permission-simulator/retrieve`, {
    query, rbac: toRbac(selected), caller_rbac: toRbac(caller),
    token, versioned_search: true,
  }, {
    headers: { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY || '' }, timeout: 30_000,
  });
  if (!Array.isArray(data?.chunks) || data.chunks.length > MAX_CANDIDATES || !data.chunks.every(validCandidate)) {
    throw new Error('Invalid simulator retrieval result');
  }
  return data;
}

async function visibleResults(db, caller, selected, retrieval, after) {
  const { chunks: candidates, document_revisions: revisions } = retrieval;
  const block = searchBlock(selected);
  const callerPolicy = documentAccessWhere(caller);
  const targetPolicy = documentAccessWhere(selected.principal);
  const visible = await db.document.findMany({
    where: { ...callerPolicy, ...(after && { id: { gt: after } }) },
    select: {
      id: true, filename: true, department_id: true, department: { select: { name: true } },
      status: true, chunk_count: true,
    },
    orderBy: { id: 'asc' }, take: DOCUMENTS_PER_PAGE + 1,
  });
  const page = visible.slice(0, DOCUMENTS_PER_PAGE);
  const ids = [...new Set([...page.map(({ id }) => id), ...candidates.map((row) => row.document_id)])];
  const allowedDocuments = block || !ids.length ? [] : await db.document.findMany({
    where: { id: { in: ids }, AND: [callerPolicy, targetPolicy] },
    select: { id: true, filename: true, status: true, chunk_count: true, access_version: true },
  });
  const granted = new Map(allowedDocuments.map((row) => [row.id, row]));

  const documents = page.map((doc) => {
    const reason = exclusion(doc, block, targetPolicy.department_id?.in, granted);
    return { id: doc.id, filename: doc.filename, department: doc.department.name, eligible: reason === null, reason };
  });
  const chunks = candidates.filter(({ document_id }) => {
    const doc = granted.get(document_id);
    return doc && indexed(doc) && (!revisions || revisions[document_id] === doc.access_version);
  }).slice(0, MAX_CHUNKS).map(({ chunk_id, document_id, page_num, sheet_name, text, score }) => ({
    chunk_id, document_id, filename: granted.get(document_id).filename, page_num, sheet_name, text, score,
  }));
  return { subject: selected.label, documents, chunks, next_cursor: visible.length > DOCUMENTS_PER_PAGE ? page.at(-1).id : null };
}

async function run(req, res) {
  const { selection, after } = req.body || {};
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const validSubject = selection?.kind === 'user' ? validId(selection.user_id)
    : selection?.kind === 'role' && validRoleSelection(selection);
  if (!validSubject || !query || query.length > 2000 || (after != null && !validId(after))) {
    return res.status(400).json({ error: 'Choose a user or role and enter a query of up to 2000 characters' });
  }

  try {
    const initial = await prisma.$transaction(async (db) => {
      const caller = await currentPrincipal(db, req.user);
      if (!caller || !can(caller, SEARCH_PERMISSION)) return null;
      const selected = await subject(db, caller, selection);
      return selected && { caller, selected };
    }, { isolationLevel: 'RepeatableRead' });
    if (!initial) return res.status(403).json({ error: 'Choose a subject below your role and within your simulator access' });
    const { caller, selected } = initial;
    const retrieval = searchBlock(selected) ? { chunks: [] }
      : await retrieve(query, selected.principal, caller, req.headers?.['x-ai-token']);

    const result = await prisma.$transaction(async (db) => {
      const freshCaller = await currentPrincipal(db, caller);
      if (!freshCaller || !can(freshCaller, SEARCH_PERMISSION) ||
          stableScope(freshCaller) !== stableScope(caller)) return null;
      const current = await subject(db, freshCaller, selection);
      if (!current || searchBlock(current) !== searchBlock(selected) ||
          stableScope(current.principal) !== stableScope(selected.principal)) return null;
      const visible = await visibleResults(db, freshCaller, current, retrieval, after);
      return canViewPersonalData(freshCaller) && canViewPersonalData(current.principal)
        ? visible : maskPersonalPayload(visible);
    }, { isolationLevel: 'RepeatableRead' });
    if (!result) return res.status(409).json({ error: 'Access changed during the simulation. Run it again.' });
    return res.set('Cache-Control', 'no-store').json(result);
  } catch (error) {
    logInternalError('[permission-simulator] run failed', error);
    return res.status(502).json({ error: 'Could not complete the permission simulation' });
  }
}

module.exports = { options, run };
