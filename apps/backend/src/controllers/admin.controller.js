const { logInternalError } = require('../utils/logging');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const crypto = require('crypto');
const { validatePassword } = require('../utils/passwordPolicy');
const audit = require('../utils/audit');
const { isDeepStrictEqual } = require('node:util');
const {
  belowRole, belowUser, holdsPermissions, reject, hierarchyMutation, writeHierarchyAudit,
} = require('../services/roleHierarchy');
const { labelAuditResources } = require('../services/auditResourceLabels');
const prisma = new PrismaClient();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function userAccessAuditValues(user) {
  return {
    role_id: user.role_id,
    department_id: user.department_id,
    additional_department_ids: (user.authorized_departments || []).map((grant) => grant.department_id).sort(),
  };
}

function departmentAuditValues(department) {
  return { name: department.name, description: department.description };
}

function manageableDepartmentIds(user) {
  if (user.is_owner || user.role_scope !== 'department') return null;
  return [...new Set([
    user.role_department_id,
    ...(user.authorized_department_ids || []),
  ].filter(Boolean))];
}

// Finds a member only inside the caller's workspace.
function findUserInWorkspace(db, id, user) {
  const departmentIds = manageableDepartmentIds(user);
  return db.user.findFirst({
    where: {
      id,
      department: {
        workspace_id: user.workspace_id,
        workspace: { org_id: user.org_id },
        ...(departmentIds && { id: { in: departmentIds } }),
      },
    },
    select: {
      id: true,
      email: true,
      role_id: true,
      owned_organization: { select: { id: true } },
      role: {
        select: {
          id: true,
          name: true,
          is_owner: true,
          position: true,
          org_id: true,
          permissions: true,
          scope: true,
          department_id: true,
        },
      },
      department_id: true,
      authorized_departments: { select: { department_id: true } },
      active: true,
    },
  });
}

const userMutation = (action, mutate) => hierarchyMutation(prisma, {
  permission: 'users:manage', action, type: 'user', conflict: 'A user with that email already exists',
}, mutate);

function roleAssignment(role) {
  return { role_id: role.id, position: role.position };
}

async function findAssignableRole(db, user, roleId, attempt) {
  if (typeof roleId !== 'string' || !roleId || roleId.length > 128) reject(400, 'Choose a role to assign');
  attempt.after = { role_id: roleId, position: null };
  const role = await db.organizationRole.findFirst({ where: { id: roleId, org_id: user.org_id } });
  if (!role) reject(404, 'Role not found');
  attempt.after = roleAssignment(role);
  if (role.scope_review_required) reject(404, 'Role not found');
  if (role.is_owner || !belowRole(user, role)) {
    reject(403, 'You can only assign available roles below your own role');
  }
  if (!holdsPermissions(user, role.permissions)) {
    reject(403, 'You cannot assign a role with permissions you do not have');
  }
  return role;
}

function validateRoleAssignment(role, departmentId, req) {
  if (role.scope !== 'department') return null;
  if (role.department_id !== departmentId) {
    return 'A department-scoped role can only be assigned to a user in its department';
  }
  if (
    !req.user.is_owner &&
    (
      !req.user.permissions.includes('departments:manage') ||
      !(req.user.department_ids || [req.user.department_id]).includes(role.department_id)
    )
  ) {
    return 'You need department-management access to assign a role for that department';
  }
  return null;
}

function validateManagedDepartment(departmentId, req) {
  const departmentIds = manageableDepartmentIds(req.user);
  if (departmentIds && !departmentIds.includes(departmentId)) {
    return 'You cannot manage users outside your department scope';
  }
  return null;
}

async function managedUser(db, req, attempt, ownerError) {
  const actor = req.user;
  const target = await findUserInWorkspace(db, req.params.id, actor);
  if (!target) reject(404, 'User not found');
  attempt.before = roleAssignment(target.role);
  if (target.owned_organization?.id === actor.org_id || target.role.is_owner) reject(403, ownerError);
  if (!belowUser(actor, { org_id: target.role.org_id, role_position: target.role.position })) {
    reject(403, 'You can only manage users below your own role');
  }
  return target;
}

// POST /admin/users
const createUser = userMutation('role.assign', async (db, req, attempt) => {
  const { email, password, role_id: roleId, department_id: departmentId, additional_department_ids: additionalDepartmentIds } = req.body || {};

  if (![email, password, roleId, departmentId].every((v) => typeof v === 'string' && v)) {
    reject(400, 'Email, password, role, and department are required.');
  }
  if (!EMAIL_RE.test(email)) {
    reject(400, 'Email: invalid email address.');
  }
  const passwordErrors = validatePassword(password);
  if (passwordErrors.length) {
    reject(400, `Password: ${passwordErrors.join(' ')}`, { code: 'WEAK_PASSWORD' });
  }
  const [department, role] = await Promise.all([
    db.department.findFirst({
      where: { id: departmentId, workspace: { id: req.user.workspace_id, org_id: req.user.org_id } },
      select: { id: true },
    }),
    findAssignableRole(db, req.user, roleId, attempt),
  ]);
  if (!department) {
    reject(404, 'Department not found');
  }
  const departmentAccessError = validateManagedDepartment(department.id, req);
  if (departmentAccessError) reject(403, departmentAccessError);
  const assignmentError = validateRoleAssignment(role, department.id, req);
  if (assignmentError) reject(403, assignmentError);

  let normalizedAdditionalIds = [];
  if (additionalDepartmentIds !== undefined) {
    if (!Array.isArray(additionalDepartmentIds) || additionalDepartmentIds.some((id) => typeof id !== 'string' || !id)) {
      reject(400, 'additional_department_ids must be an array of department IDs');
    }
    normalizedAdditionalIds = [...new Set(additionalDepartmentIds.filter((id) => id !== departmentId))];
    const inaccessibleDepartment = normalizedAdditionalIds.find(
      (id) => validateManagedDepartment(id, req)
    );
    if (inaccessibleDepartment) {
      reject(403, 'You cannot grant access to departments outside your scope');
    }
    if (normalizedAdditionalIds.length) {
      const validDepartments = await db.department.findMany({
        where: { id: { in: normalizedAdditionalIds }, workspace: { id: req.user.workspace_id, org_id: req.user.org_id } },
        select: { id: true },
      });
      if (validDepartments.length !== normalizedAdditionalIds.length) {
        reject(404, 'One or more additional departments were not found');
      }
    }
  }

  const password_hash = await bcrypt.hash(password, 10);

  const user = await db.user.create({
    data: {
      email: email.trim().toLowerCase(),
      password_hash,
      role_id: role.id,
      department_id: department.id,
      authorized_departments: {
        create: normalizedAdditionalIds.map((id) => ({ department_id: id })),
      },
    },
    select: {
      id: true,
      email: true,
      role_id: true,
      role: { select: { id: true, name: true } },
      department_id: true,
      authorized_departments: { select: { department_id: true } },
      active: true,
    },
  });

  attempt.resource.id = user.id;
  await writeHierarchyAudit(db, req, attempt);
  await audit.write(db, req, 'user.create', attempt.resource);
  return { status: 201, body: {
    user: {
      ...user,
      additional_department_ids: user.authorized_departments.map((grant) => grant.department_id),
      role: role.name,
      role_is_owner: false,
      role_scope: role.scope,
      role_department_id: role.department_id,
    },
  } };
});
// GET /admin/users
// Optional filters: ?department_id=...&role_id=...&limit=50&offset=0
async function listUsers(req, res) {
  try {
    const { department_id: departmentId, role_id: roleId } = req.query;

    // Read limit/offset as numbers, with safe defaults and a cap
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    // The org filter always comes from the token, never from the request.
    // The other filters only narrow the result inside that org.
    const manageableDepartments = manageableDepartmentIds(req.user);
    const where = {
      department: { workspace: { id: req.user.workspace_id, org_id: req.user.org_id } },
      ...(manageableDepartments
        ? { department_id: { in: departmentId
          ? manageableDepartments.filter((id) => id === departmentId)
          : manageableDepartments } }
        : departmentId && { department_id: departmentId }),
      ...(roleId && { role_id: roleId }),
    };

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          role_id: true,
          owned_organization: { select: { id: true } },
          role: {
            select: {
              id: true,
              org_id: true,
              position: true,
              name: true,
              is_owner: true,
              scope: true,
              department_id: true,
              department: { select: { name: true } },
            },
          },
          department_id: true,
          authorized_departments: { select: { department_id: true, department: { select: { name: true } } } },
          active: true,
        },
        orderBy: { email: 'asc' },
        take: limit,
        skip: offset,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      users: users.map(({ role, owned_organization, authorized_departments, ...user }) => ({
        ...user,
        additional_department_ids: (authorized_departments || []).map((grant) => grant.department_id),
        additional_departments: (authorized_departments || []).map((grant) => ({
          id: grant.department_id,
          name: grant.department?.name,
        })),
        role: role.name,
        role_is_owner: role.is_owner,
        role_scope: role.scope,
        role_department_id: role.department_id,
        role_department: role.department?.name ?? null,
        can_manage: !role.is_owner && owned_organization?.id !== req.user.org_id &&
          belowUser(req.user, { org_id: role.org_id, role_position: role.position }),
      })),
      total,
      limit,
      offset,
    });
  } catch (err) {
    logInternalError('[admin] user mutation failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}
// POST /admin/workspaces  (Admin only)
async function createWorkspace(req, res) {
  try {
    const { name } = req.body || {};

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' });
    }

    // org_id comes from the token, never from the request body,
    // so an admin can only create workspaces in their own organization
    const workspace = await prisma.workspace.create({
      data: {
        name: name.trim(),
        org_id: req.user.org_id,
        departments: { create: { name: 'General', is_default: true } },
      },
      select: { id: true, name: true, org_id: true },
    });

    res.status(201).json({ workspace });
  } catch (err) {
    logInternalError('[admin] workspace creation failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// GET /admin/workspaces  (Admin only)
// Lists the workspaces of the admin's own organization
async function listWorkspaces(req, res) {
  try {
    const workspaces = await prisma.workspace.findMany({
      where: { org_id: req.user.org_id },
      select: { id: true, name: true, org_id: true },
      orderBy: { name: 'asc' },
    });

    res.json({ workspaces });
  } catch (err) {
    logInternalError('[admin] workspace lookup failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// GET /admin/workspaces/:workspaceId (Admin only)
async function getWorkspaceDashboard(req, res) {
  try {
    const workspace = await prisma.workspace.findFirst({
      where: { id: req.params.workspaceId, org_id: req.user.org_id },
      select: {
        id: true,
        name: true,
        organization: { select: { name: true } },
        departments: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            _count: { select: { users: true, documents: true } },
            users: {
              orderBy: { email: 'asc' },
              select: {
                id: true,
                email: true,
                role: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const departments = workspace.departments.map((department) => ({
      id: department.id,
      name: department.name,
      member_count: department._count.users,
      document_count: department._count.documents,
      members: department.users.map(({ role, ...member }) => ({
        ...member,
        role_id: role.id,
        role: role.name,
      })),
    }));

    res.json({
      workspace: {
        id: workspace.id,
        name: workspace.name,
        organization_name: workspace.organization.name,
        departments,
        stats: {
          members: departments.reduce((total, department) => total + department.member_count, 0),
          departments: departments.length,
          documents: departments.reduce((total, department) => total + department.document_count, 0),
        },
      },
    });
  } catch (err) {
    logInternalError('[admin] workspace dashboard lookup failed', err);
    res.status(500).json({ error: 'Failed to load workspace dashboard' });
  }
}

// PATCH /admin/workspaces/:workspaceId (Admin only)
async function updateWorkspace(req, res) {
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
    return res.status(400).json({ error: 'Workspace name must be between 1 and 120 characters' });
  }

  try {
    const result = await prisma.workspace.updateMany({
      where: { id: req.params.workspaceId, org_id: req.user.org_id },
      data: { name: name.trim() },
    });
    if (!result.count) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: req.params.workspaceId },
      select: { id: true, name: true },
    });
    res.json({ workspace });
  } catch (err) {
    logInternalError('[admin] workspace update failed', err);
    res.status(500).json({ error: 'Failed to update workspace' });
  }
}

// PATCH /admin/users/:id
const updateUserAction = (req) => req.body?.role_id === undefined ? 'user.update' : 'role.assign';
const updateUser = userMutation(updateUserAction, async (db, req, attempt) => {
  const target = await managedUser(db, req, attempt, 'The organization Owner account cannot be changed here');
  const { email, role_id: roleId, department_id: departmentId, additional_department_ids: additionalDepartmentIds } = req.body || {};
  const data = {};

  if (email !== undefined) {
    if (typeof email !== 'string' || !EMAIL_RE.test(email)) {
      reject(400, 'Email: invalid email address.');
    }
    data.email = email.trim().toLowerCase();
  }

  let nextRole = target.role;
  if (roleId !== undefined) {
    nextRole = await findAssignableRole(db, req.user, roleId, attempt);
    data.role_id = nextRole.id;
  }

  if (departmentId !== undefined) {
    const dept = await db.department.findFirst({
      where: { id: departmentId, workspace: { id: req.user.workspace_id, org_id: req.user.org_id } },
    });
    if (!dept) reject(404, 'Department not found');
    const departmentAccessError = validateManagedDepartment(dept.id, req);
    if (departmentAccessError) reject(403, departmentAccessError);
    data.department_id = departmentId;
    data.authorized_departments = { deleteMany: { department_id: departmentId } };
  }

  const assignmentError = validateRoleAssignment(
    nextRole,
    departmentId !== undefined ? departmentId : target.department_id,
    req
  );
  if (assignmentError) reject(403, assignmentError);

  if (additionalDepartmentIds !== undefined) {
    if (!Array.isArray(additionalDepartmentIds) || additionalDepartmentIds.some((id) => typeof id !== 'string' || !id)) {
      reject(400, 'additional_department_ids must be an array of department IDs');
    }
    const primaryDepartmentId = departmentId !== undefined ? departmentId : target.department_id;
    const normalizedAdditionalIds = [...new Set(additionalDepartmentIds.filter((id) => id !== primaryDepartmentId))];
    const inaccessibleDepartment = normalizedAdditionalIds.find(
      (id) => validateManagedDepartment(id, req)
    );
    if (inaccessibleDepartment) {
      reject(403, 'You cannot grant access to departments outside your scope');
    }
    if (normalizedAdditionalIds.length) {
      const validDepartments = await db.department.findMany({
        where: { id: { in: normalizedAdditionalIds }, workspace: { id: req.user.workspace_id, org_id: req.user.org_id } },
        select: { id: true },
      });
      if (validDepartments.length !== normalizedAdditionalIds.length) {
        reject(404, 'One or more additional departments were not found');
      }
    }
    data.authorized_departments = {
      deleteMany: {},
      create: normalizedAdditionalIds.map((id) => ({ department_id: id })),
    };
  }

  if (!Object.keys(data).length) {
    reject(400, 'Nothing to update');
  }

  const user = await db.user.update({
    where: { id: target.id },
    data,
    select: {
      id: true,
      email: true,
      role_id: true,
      role: {
        select: {
          id: true,
          name: true,
          is_owner: true,
          scope: true,
          department_id: true,
          department: { select: { name: true } },
        },
      },
      department_id: true,
      authorized_departments: { select: { department_id: true } },
      active: true,
    },
  });
  const before = userAccessAuditValues(target);
  const after = userAccessAuditValues(user);
  if (!isDeepStrictEqual(before, after)) {
    await audit.write(db, req, 'user.access.update', attempt.resource, { before, after });
  }
  if (roleId !== undefined) await writeHierarchyAudit(db, req, attempt);
  await audit.write(db, req, 'user.update', attempt.resource);
  return { body: {
    user: {
      ...user,
      additional_department_ids: (user.authorized_departments || []).map((grant) => grant.department_id),
      role: user.role.name,
      role_is_owner: user.role.is_owner,
      role_scope: user.role.scope,
      role_department_id: user.role.department_id,
      role_department: user.role.department?.name ?? null,
    },
  } };
});
// POST /admin/users/:id/reset-password  (Admin only)
const resetPassword = userMutation('admin.password_reset', async (db, req, attempt) => {
  const target = await managedUser(db, req, attempt, 'The organization Owner must change their own password');
  if (!holdsPermissions(req.user, target.role.permissions)) {
    reject(403, 'You cannot reset the password for a role with permissions you do not have');
  }

  const tempPassword = crypto.randomBytes(9).toString('base64url');
  const password_hash = await bcrypt.hash(tempPassword, 10);

  // A reset also clears any account lock, so the user can log in
  // with the new password right away
  await db.user.update({
    where: { id: target.id },
    data: { password_hash, failed_login_attempts: 0, locked_until: null },
  });
  await db.refreshToken.deleteMany({ where: { user_id: target.id } });
  await audit.write(db, req, attempt.action, attempt.resource);

  return { body: { temp_password: tempPassword, message: 'Share this with the user securely.' } };
});
// Shared by deactivate and reactivate
const setActive = (active) => userMutation(active ? 'user.reactivate' : 'user.deactivate', async (db, req, attempt) => {
  const target = await managedUser(db, req, attempt, 'The organization Owner account cannot be deactivated');

  await db.user.update({ where: { id: target.id }, data: { active } });
  if (!active) await db.refreshToken.deleteMany({ where: { user_id: target.id } });
  await audit.write(db, req, attempt.action, attempt.resource);
  return { body: { message: active ? 'User reactivated.' : 'User deactivated.' } };
});
const deactivateUser = setActive(false);
const reactivateUser = setActive(true);
function normalizeGapQuestion(question) {
  return question.toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

// GET /admin/knowledge-gaps (Workspace admin only)
async function listKnowledgeGaps(req, res) {
  try {
    const departmentIds = manageableDepartmentIds(req.user);
    const scopedActors = departmentIds
      ? await prisma.user.findMany({
          where: {
            department: {
              id: { in: departmentIds },
              workspace: { org_id: req.user.org_id },
            },
          },
          select: { id: true },
        })
      : null;
    if (scopedActors?.length === 0) return res.json({ clusters: [], inputs_scanned: 0 });

    const rows = await prisma.aiAnswerHistory.findMany({
      where: {
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        has_answer: false,
        ...(scopedActors && { user_id: { in: scopedActors.map(({ id }) => id) } }),
        created_at: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
      },
      orderBy: { created_at: 'desc' },
      take: 1000,
      select: { id: true, question: true, created_at: true },
    });
    const groups = new Map();
    for (const row of rows) {
      const key = normalizeGapQuestion(row.question);
      if (!key) continue;
      const cluster = groups.get(key) || {
        key,
        topic: row.question.trim(),
        count: 0,
        inputs: [],
        first_seen: row.created_at,
        last_seen: row.created_at,
      };
      cluster.count += 1;
      if (cluster.inputs.length < 5) cluster.inputs.push({ id: row.id, question: row.question, created_at: row.created_at });
      if (row.created_at < cluster.first_seen) cluster.first_seen = row.created_at;
      if (row.created_at > cluster.last_seen) cluster.last_seen = row.created_at;
      groups.set(key, cluster);
    }
    const clusters = [...groups.values()]
      .map((cluster) => ({ ...cluster, recurring: cluster.count > 1 }))
      .sort((left, right) => right.count - left.count || right.last_seen - left.last_seen)
      .slice(0, 100);
    return res.json({ clusters, inputs_scanned: rows.length });
  } catch (err) {
    logInternalError('[admin] knowledge gap query failed', err);
    return res.status(500).json({ error: 'Failed to load knowledge gaps' });
  }
}

// GET /admin/analytics/queries  (Admin only)
// Questions asked per day over the last 7 days (UTC), for the admin's own organization
async function queryAnalytics(req, res) {
  try {
    const DAYS = 7;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = new Date();
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const firstDayStart = todayStart - (DAYS - 1) * DAY_MS;

    const departmentIds = manageableDepartmentIds(req.user);
    const scopedActors = departmentIds
      ? await prisma.user.findMany({
          where: {
            department: {
              id: { in: departmentIds },
              workspace: { org_id: req.user.org_id },
            },
          },
          select: { id: true },
        })
      : null;

    const rows = scopedActors?.length === 0
      ? []
      : await prisma.auditLog.findMany({
          where: {
            org_id: req.user.org_id,
            action: 'search',
            created_at: { gte: new Date(firstDayStart), lt: new Date(todayStart + DAY_MS) },
            ...(scopedActors && { actor_id: { in: scopedActors.map(({ id }) => id) } }),
          },
          select: { created_at: true },
        });

    // Count rows per day
    const counts = {};
    for (const row of rows) {
      const day = row.created_at.toISOString().slice(0, 10);
      counts[day] = (counts[day] || 0) + 1;
    }

    // Always return all 7 days, oldest first, even when the count is 0
    const data = [];
    for (let i = 0; i < DAYS; i++) {
      const day = new Date(firstDayStart + i * DAY_MS).toISOString().slice(0, 10);
      data.push({ date: day, count: counts[day] || 0 });
    }

    res.json({ data });
  } catch (err) {
    logInternalError('[admin] query analytics failed', err);
    res.status(500).json({ error: 'Failed to load query analytics' });
  }
}

async function usageAnalytics(req, res) {
  try {
    const days = 7;
    const departmentIds = manageableDepartmentIds(req.user);
    const since = new Date(Date.now() - days * 86_400_000);
    const where = {
      org_id: req.user.org_id, workspace_id: req.user.workspace_id,
      created_at: { gte: since },
      ...(departmentIds && { query_department_id: { in: departmentIds } }),
    };
    const [groups, roles, recurring] = await Promise.all([
      prisma.aiAnswerHistory.groupBy({
        by: ['query_role_id', 'has_answer'], where,
        _count: { _all: true, latency_ms: true }, _sum: { latency_ms: true },
      }),
      prisma.organizationRole.findMany({
        where: { org_id: req.user.org_id }, select: { id: true, name: true },
      }),
      req.user.is_owner ? prisma.aiAnswerHistory.groupBy({
        by: ['question'], where,
        _count: { question: true }, orderBy: [{ _count: { question: 'desc' } }, { question: 'asc' }],
        having: { question: { _count: { gte: 3 } } }, take: 10,
      }) : [],
    ]);
    const roleNames = new Map(roles.map(({ id, name }) => [id, name]));
    const byRole = new Map();
    for (const group of groups) {
      const id = group.query_role_id;
      const row = byRole.get(id) || {
        role_id: id, role: roleNames.get(id) || 'Unknown role', count: 0,
        unanswered: 0, measured: 0, latency: 0,
      };
      row.count += group._count._all;
      if (!group.has_answer) row.unanswered += group._count._all;
      row.measured += group._count.latency_ms;
      row.latency += group._sum.latency_ms || 0;
      byRole.set(id, row);
    }
    const usage = [...byRole.values()].map(({ measured, latency, ...row }) => ({
      ...row, average_latency_ms: measured ? Math.round(latency / measured) : null,
    })).sort((left, right) => right.count - left.count);
    return res.set('Cache-Control', 'private, no-store').json({
      days, usage, top_queries: recurring.map((row) => ({ question: row.question, count: row._count.question })),
    });
  } catch (error) {
    logInternalError('[admin] usage analytics failed', error);
    return res.status(500).json({ error: 'Failed to load usage analytics' });
  }
}

async function retrievalAnalytics(req, res) {
  try {
    const DAYS = 7;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const now = new Date();
    const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const firstDayStart = todayStart - (DAYS - 1) * DAY_MS;
    const departmentIds = manageableDepartmentIds(req.user);
    const rows = await prisma.retrievalTrace.findMany({
      where: {
        org_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
        created_at: { gte: new Date(firstDayStart), lt: new Date(todayStart + DAY_MS) },
        ...(departmentIds && { department_id: { in: departmentIds } }),
      },
      select: { created_at: true, latency_ms: true, prompt_tokens: true, output_tokens: true },
    });
    const byDay = new Map();
    for (let day = firstDayStart; day < todayStart + DAY_MS; day += DAY_MS) {
      byDay.set(new Date(day).toISOString().slice(0, 10), {
        date: new Date(day).toISOString().slice(0, 10), count: 0, latency_ms: 0,
        prompt_tokens: 0, output_tokens: 0, token_counted: 0,
      });
    }
    for (const row of rows) {
      const day = byDay.get(row.created_at.toISOString().slice(0, 10));
      if (!day) continue;
      day.count += 1;
      day.latency_ms += row.latency_ms;
      if (row.prompt_tokens != null && row.output_tokens != null) {
        day.prompt_tokens += row.prompt_tokens;
        day.output_tokens += row.output_tokens;
        day.token_counted += 1;
      }
    }
    const data = [...byDay.values()].map(({ token_counted, ...day }) => ({
      ...day,
      avg_latency_ms: day.count ? Math.round(day.latency_ms / day.count) : 0,
      prompt_tokens: token_counted ? day.prompt_tokens : null,
      output_tokens: token_counted ? day.output_tokens : null,
    }));
    return res.set('Cache-Control', 'no-store').json({ data });
  } catch (error) {
    logInternalError('[admin] retrieval analytics failed', error);
    return res.status(500).json({ error: 'Failed to load retrieval analytics' });
  }
}

// GET /admin/departments
async function listDepartments(req, res) {
  try {
    const { workspace_id: workspaceId } = req.query;
    const departmentIds = manageableDepartmentIds(req.user);
    const departments = await prisma.department.findMany({
      where: {
        workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
        ...(departmentIds && { id: { in: departmentIds } }),
        ...(workspaceId && { workspace_id: workspaceId }),
      },
      select: {
        id: true,
        name: true,
        description: true,
        is_default: true,
        workspace_id: true,
        workspace: {
          select: {
            id: true,
            name: true,
            org_id: true,
          },
        },
        _count: {
          select: {
            users: true,
            documents: true,
            authorized_users: true,
          },
        },
      },
      orderBy: {
        name: 'asc',
      },
    });

    res.json({ departments });
  } catch (err) {
    logInternalError('[admin] list departments failed', err);
    res.status(500).json({ error: 'Failed to load departments' });
  }
}

// GET /admin/departments/:id
async function getDepartment(req, res) {
  try {
    const { id: departmentId } = req.params;
    const department = await prisma.department.findFirst({
      where: {
        id: departmentId,
        workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
        ...(manageableDepartmentIds(req.user) && {
          id: { in: manageableDepartmentIds(req.user) },
        }),
      },
      select: {
        id: true,
        name: true,
        description: true,
        is_default: true,
        workspace_id: true,
        workspace: {
          select: {
            id: true,
            name: true,
            org_id: true,
          },
        },
        _count: {
          select: {
            users: true,
            documents: true,
            authorized_users: true,
          },
        },
      },
    });

    if (!department) {
      return res.status(404).json({ error: 'Department not found' });
    }

    res.json({ department });
  } catch (err) {
    logInternalError('[admin] get department failed', err);
    res.status(500).json({ error: 'Failed to load department' });
  }
}

// POST /admin/departments
async function createDepartment(req, res) {
  try {
    if (req.user.role_scope === 'department' && !req.user.is_owner) {
      return res.status(403).json({ error: 'Department-scoped roles cannot create departments' });
    }
    const { workspace_id, name, description } = req.body || {};

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Department name is required' });
    }
    if (name.trim().length > 120) {
      return res.status(400).json({ error: 'Department name must be 120 characters or fewer' });
    }

    const targetWorkspaceId = workspace_id || req.user.workspace_id;
    if (targetWorkspaceId !== req.user.workspace_id) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const existing = await prisma.department.findFirst({
      where: {
        name: name.trim(),
        workspace_id: targetWorkspaceId,
      },
    });
    if (existing) {
      return res.status(409).json({ error: 'A department with this name already exists' });
    }

    const department = await prisma.department.create({
      data: {
        name: name.trim(),
        description: typeof description === 'string' && description.trim() ? description.trim() : null,
        workspace_id: targetWorkspaceId,
      },
      select: {
        id: true,
        name: true,
        description: true,
        is_default: true,
        workspace_id: true,
        workspace: { select: { id: true, name: true } },
      },
    });

    await audit.logChange(req, 'department.create', { type: 'department', id: department.id }, null,
      departmentAuditValues(department));
    res.status(201).json({ department });
  } catch (err) {
    logInternalError('[admin] create department failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// PATCH /admin/departments/:id
async function updateDepartment(req, res) {
  try {
    const { id: departmentId } = req.params;
    const { name, description } = req.body || {};

    if (name === undefined && description === undefined) {
      return res.status(400).json({ error: 'Provide a name or description to update' });
    }

    const department = await prisma.department.findFirst({
      where: {
        id: departmentId,
        workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
        ...(manageableDepartmentIds(req.user) && {
          id: { in: manageableDepartmentIds(req.user) },
        }),
      },
      select: { id: true, name: true, description: true, is_default: true },
    });

    if (!department) {
      return res.status(404).json({ error: 'Department not found' });
    }

    const updateData = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Department name is required' });
      }
      if (name.trim().length > 120) {
        return res.status(400).json({ error: 'Department name must be 120 characters or fewer' });
      }
      const duplicate = await prisma.department.findFirst({
        where: {
          name: name.trim(),
          workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
          id: { not: departmentId },
        },
      });
      if (duplicate) {
        return res.status(409).json({ error: 'Another department with this name already exists' });
      }
      updateData.name = name.trim();
    }

    if (description !== undefined) {
      updateData.description = typeof description === 'string' && description.trim() ? description.trim() : null;
    }

    const updatedDept = await prisma.department.update({
      where: { id: departmentId },
      data: updateData,
      select: {
        id: true,
        name: true,
        description: true,
        is_default: true,
        workspace_id: true,
        workspace: { select: { id: true, name: true } },
      },
    });

    await audit.logChange(req, 'department.update', { type: 'department', id: updatedDept.id },
      departmentAuditValues(department), departmentAuditValues(updatedDept));
    res.json({ department: updatedDept });
  } catch (err) {
    logInternalError('[admin] update department failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

// DELETE /admin/departments/:id
async function deleteDepartment(req, res) {
  try {
    const { id: departmentId } = req.params;

    const department = await prisma.department.findFirst({
      where: {
        id: departmentId,
        workspace: { id: req.user.workspace_id, org_id: req.user.org_id },
        ...(manageableDepartmentIds(req.user) && {
          id: { in: manageableDepartmentIds(req.user) },
        }),
      },
      select: { id: true, name: true, is_default: true },
    });

    if (!department) {
      return res.status(404).json({ error: 'Department not found' });
    }
    if (department.is_default) {
      return res.status(400).json({
        error: 'The default department cannot be deleted',
        code: 'DEFAULT_DEPARTMENT_PROTECTED',
      });
    }

    const [userCount, documentCount, authorizedUserCount, roleCount] = await Promise.all([
      prisma.user.count({ where: { department_id: departmentId } }),
      prisma.document.count({ where: { department_id: departmentId } }),
      prisma.userAuthorizedDepartment.count({ where: { department_id: departmentId } }),
      prisma.organizationRole.count({ where: { department_id: departmentId } }),
    ]);

    if (userCount > 0 || documentCount > 0 || authorizedUserCount > 0 || roleCount > 0) {
      return res.status(409).json({
        error: "Cannot delete a department with assigned users (" + userCount + "), additional access grants (" + authorizedUserCount + "), roles (" + roleCount + "), or documents (" + documentCount + "). Reassign them first.",
        code: 'DEPARTMENT_HAS_RECORDS',
        userCount,
        documentCount,
        authorizedUserCount,
        roleCount,
      });
    }

    const deleted = await prisma.department.delete({
      where: { id: departmentId },
    });
    await audit.logChange(req, 'department.delete', { type: 'department', id: departmentId },
      departmentAuditValues(deleted), null);

    res.json({ message: 'Department deleted successfully', id: departmentId });
  } catch (err) {
    logInternalError('[admin] delete department failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

const MAX_AUDIT_PAGE_SIZE = 100;

function decodeAuditCursor(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(value)) {
    throw new Error('Invalid audit cursor');
  }
  const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  if (!Array.isArray(cursor) || cursor.length !== 2) throw new Error('Invalid audit cursor');
  const [id, timestamp] = cursor;
  if (typeof id !== 'string' || !id || id.includes('\0') || typeof timestamp !== 'string') {
    throw new Error('Invalid audit cursor');
  }
  const createdAt = new Date(timestamp);
  if (createdAt.toISOString() !== timestamp) throw new Error('Invalid audit cursor');
  return { id, createdAt };
}

function parseAuditDate(value, endOfDay = false) {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    return null;
  }

  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00.000Z`);
  const date = new Date(value);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day ||
    Number.isNaN(date.getTime())) {
    return null;
  }

  if (endOfDay && value === day) date.setUTCHours(23, 59, 59, 999);
  return date;
}

const MAX_AUDIT_EXPORT_ROWS = 1000;
const AUDIT_CSV_COLUMNS = [
  'id', 'created_at', 'org_id', 'workspace_id', 'actor_id', 'actor_email',
  'action', 'resource_type', 'resource_id', 'status', 'ip', 'user_agent',
  'request_id', 'metadata',
];

function auditCsvCell(value) {
  let text = value == null ? '' : value instanceof Date ? value.toISOString()
    : typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Quoting alone does not stop spreadsheet applications from evaluating formulas.
  if (/^\s*[=+@-]|^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

async function listAuditLogs(req, res, next, csv = false) {
  const orgId = req.user.org_id;
  if (!orgId) {
    return res.status(403).json({ error: 'You do not have permission to do this' });
  }

  const where = { org_id: orgId };
  for (const field of ['actor_id', 'action', 'resource_type', 'resource_id']) {
    const value = req.query[field];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.trim()) {
      return res.status(400).json({ error: `${field} must be a non-empty string` });
    }
    where[field] = value;
  }

  const { actor } = req.query;
  if (actor !== undefined) {
    if (typeof actor !== 'string' || !actor.trim() || actor.length > 254) {
      return res.status(400).json({ error: 'User search must contain 1 to 254 characters' });
    }
    where.AND = actor.trim().split(/\s+/u).map((term) => ({
      actor_email: { contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' },
    }));
  }

  const { from, to } = req.query;
  const start = parseAuditDate(from);
  const end = parseAuditDate(to, true);
  if ((from !== undefined && !start) || (to !== undefined && !end)) {
    return res.status(400).json({ error: 'from and to must be ISO dates or timestamps with a timezone' });
  }
  if (start && end && start > end) {
    return res.status(400).json({ error: 'from must be earlier than or equal to to' });
  }
  if (start || end) {
    where.created_at = { ...(start && { gte: start }), ...(end && { lte: end }) };
  }

  let limit = MAX_AUDIT_PAGE_SIZE;
  if (!csv) {
    const { limit: requestedLimit, cursor: requestedCursor } = req.query;
    if (requestedLimit !== undefined && (
      typeof requestedLimit !== 'string' ||
      !/^[1-9]\d*$/.test(requestedLimit) ||
      Number(requestedLimit) > MAX_AUDIT_PAGE_SIZE
    )) {
      return res.status(400).json({ error: 'limit must be an integer from 1 to 100' });
    }
    limit = Number(requestedLimit ?? MAX_AUDIT_PAGE_SIZE);
    if (requestedCursor !== undefined) {
      let cursor;
      try {
        cursor = decodeAuditCursor(requestedCursor);
      } catch {
        return res.status(400).json({ error: 'Invalid audit cursor' });
      }
      (where.AND ??= []).push({
        // Give the organization/timestamp index a bound to seek to.
        created_at: { lte: cursor.createdAt },
        OR: [
          { created_at: { lt: cursor.createdAt } },
          { created_at: cursor.createdAt, id: { lt: cursor.id } },
        ],
      });
    }
  }

  try {
    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: csv ? MAX_AUDIT_EXPORT_ROWS : limit + 1,
    });
    if (!csv) {
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return res.json({
        rows: await labelAuditResources(prisma, page, orgId),
        nextCursor: rows.length > limit
          ? Buffer.from(JSON.stringify([last.id, last.created_at])).toString('base64url')
          : null,
      });
    }

    const lines = [AUDIT_CSV_COLUMNS.join(',')];
    for (const row of rows) {
      lines.push(AUDIT_CSV_COLUMNS.map((column) => auditCsvCell(row[column])).join(','));
    }
    return res.attachment('audit-logs.csv')
      .type('text/csv')
      .set('Cache-Control', 'no-store')
      .send(lines.join('\r\n') + '\r\n');
  } catch (err) {
    return next(err);
  }
}

function exportAuditLogs(req, res, next) {
  return listAuditLogs(req, res, next, true);
}

module.exports = {
  listAuditLogs,
  exportAuditLogs,
  updateUser,
  resetPassword,
  deactivateUser,
  reactivateUser,
  createUser,
  listUsers,
  createWorkspace,
  listWorkspaces,
  getWorkspaceDashboard,
  updateWorkspace,
  createDepartment,
  listDepartments,
  getDepartment,
  updateDepartment,
  deleteDepartment,
  listKnowledgeGaps,
  queryAnalytics,
  retrievalAnalytics,
  usageAnalytics,
};
