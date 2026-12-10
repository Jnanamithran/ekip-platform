const { PrismaClient } = require('@prisma/client');
const audit = require('../utils/audit');

const prisma = new PrismaClient();
const POLICY_MODES = new Set([
  'UNCONFIGURED',
  'DEDICATED_SOURCE',
  'MAPPED_ROW_POLICY',
  'NATIVE_RESTRICTED_SOURCE',
  'LEGACY_TENANT_COLUMNS',
]);
const ROW_SCOPES = new Set(['organization', 'workspace', 'department', 'role']);

function sourceWhere(req, sourceId) {
  return {
    id: sourceId,
    workspace_id: req.user.workspace_id,
    workspace: { org_id: req.user.org_id },
  };
}

function tableMap(schema) {
  return new Map((schema?.tables || []).map((table) => [
    `${table.schema || 'public'}\u0000${table.name}`,
    new Set((table.columns || []).map((column) => column.name)),
  ]));
}

function validNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}

async function getDataSourcePolicy(req, res, next) {
  try {
    const source = await prisma.dataSource.findFirst({
      where: sourceWhere(req, req.params.id),
      select: {
        id: true,
        name: true,
        authorization_mode: true,
        is_active: true,
        policy_version: true,
        connection_verified_at: true,
        schema_cache: true,
        schema_refreshed_at: true,
        table_grants: {
          select: {
            role_id: true,
            schema_name: true,
            table_name: true,
            all_columns: true,
            columns: { select: { column_name: true } },
          },
        },
        row_policies: {
          select: {
            schema_name: true,
            table_name: true,
            column_name: true,
            scope_type: true,
            scope_id: true,
            external_value: true,
          },
        },
      },
    });
    if (!source) return res.status(404).json({ error: 'Data source not found' });
    const [availableRoles, departments] = await Promise.all([
      prisma.organizationRole.findMany({
        where: { org_id: req.user.org_id, scope_review_required: false },
        select: { id: true, name: true, scope: true, department_id: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      prisma.department.findMany({
        where: {
          workspace_id: req.user.workspace_id,
          workspace: { org_id: req.user.org_id },
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return res.json({
      ...source,
      schema: source.schema_cache,
      schema_cache: undefined,
      available_roles: availableRoles,
      departments,
      scope_context: {
        organization_id: req.user.org_id,
        workspace_id: req.user.workspace_id,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateDataSourcePolicy(req, res, next) {
  const { authorization_mode: mode, table_grants: grants, row_policies: policies } = req.body || {};
  if (!POLICY_MODES.has(mode) || mode === 'UNCONFIGURED') {
    return res.status(400).json({ error: 'Select a supported authorization mode' });
  }
  if (!Array.isArray(grants) || !Array.isArray(policies)) {
    return res.status(400).json({ error: 'Table grants and row policies must be arrays' });
  }

  try {
    const source = await prisma.dataSource.findFirst({
      where: sourceWhere(req, req.params.id),
      select: {
        id: true,
        authorization_mode: true,
        schema_cache: true,
        workspace: { select: { org_id: true } },
      },
    });
    if (!source) return res.status(404).json({ error: 'Data source not found' });
    if (
      mode === 'LEGACY_TENANT_COLUMNS' &&
      source.authorization_mode !== 'LEGACY_TENANT_COLUMNS'
    ) {
      return res.status(400).json({ error: 'Legacy mode is reserved for migrated sources' });
    }

    const availableTables = tableMap(source.schema_cache);
    if (!availableTables.size) {
      return res.status(409).json({ error: 'Refresh the data source schema before configuring access' });
    }

    const roleIds = [...new Set(grants.map((grant) => grant?.role_id))];
    if (
      grants.some((grant) => !validNonEmptyString(grant?.role_id)) ||
      roleIds.some((id) => !validNonEmptyString(id))
    ) {
      return res.status(400).json({ error: 'Each table grant needs a unique role_id' });
    }
    const roles = roleIds.length
      ? await prisma.organizationRole.findMany({
          where: {
            id: { in: roleIds },
            org_id: req.user.org_id,
            scope_review_required: false,
          },
          select: { id: true },
        })
      : [];
    if (roles.length !== roleIds.length) {
      return res.status(400).json({ error: 'Every grant role must belong to this organization and be active' });
    }

    const grantRows = [];
    const columnRows = [];
    const grantKeys = new Set();
    for (const grant of grants) {
      const { role_id: roleId, schema_name: schemaName, table_name: tableName, columns } = grant;
      const key = `${schemaName}\u0000${tableName}`;
      const availableColumns = availableTables.get(key);
      if (!validNonEmptyString(schemaName) || !validNonEmptyString(tableName) || !availableColumns) {
        return res.status(400).json({ error: 'A table grant references an unknown schema or table' });
      }
      const grantKey = `${roleId}\u0000${key}`;
      if (grantKeys.has(grantKey)) {
        return res.status(400).json({ error: 'Duplicate table grant' });
      }
      grantKeys.add(grantKey);
      if (columns !== null && (
        !Array.isArray(columns) ||
        !columns.length ||
        columns.some((column) => !validNonEmptyString(column) || !availableColumns.has(column)) ||
        new Set(columns).size !== columns.length
      )) {
        return res.status(400).json({ error: 'Column grants must be a non-empty list of known columns or null' });
      }
      grantRows.push({
        data_source_id: source.id,
        role_id: roleId,
        schema_name: schemaName,
        table_name: tableName,
        all_columns: columns === null,
      });
      if (columns !== null) {
        columnRows.push(...columns.map((columnName) => ({
          data_source_id: source.id,
          role_id: roleId,
          schema_name: schemaName,
          table_name: tableName,
          column_name: columnName,
        })));
      }
    }

    const normalizedPolicies = [];
    const policyKeys = new Set();
    const departments = new Set();
    const policyRoleIds = new Set();
    for (const policy of policies) {
      const {
        schema_name: schemaName, table_name: tableName, column_name: columnName,
        scope_type: scopeType, scope_id: scopeId, external_value: externalValue,
      } = policy || {};
      const key = `${schemaName}\u0000${tableName}`;
      const availableColumns = availableTables.get(key);
      const policyKey = `${key}\u0000${columnName}\u0000${scopeType}\u0000${scopeId}`;
      if (
        !validNonEmptyString(schemaName) ||
        !validNonEmptyString(tableName) ||
        !availableColumns ||
        !validNonEmptyString(columnName) ||
        !availableColumns.has(columnName) ||
        !ROW_SCOPES.has(scopeType) ||
        !validNonEmptyString(scopeId) ||
        !validNonEmptyString(externalValue) ||
        externalValue.length > 2048 ||
        policyKeys.has(policyKey)
      ) {
        return res.status(400).json({ error: 'A row policy contains an invalid or duplicate mapping' });
      }
      if (scopeType === 'organization' && scopeId !== req.user.org_id) {
        return res.status(400).json({ error: 'Row policies cannot reference another organization' });
      }
      if (scopeType === 'workspace' && scopeId !== req.user.workspace_id) {
        return res.status(400).json({ error: 'Row policies cannot reference another workspace' });
      }
      if (scopeType === 'department') departments.add(scopeId);
      if (scopeType === 'role') policyRoleIds.add(scopeId);
      policyKeys.add(policyKey);
      normalizedPolicies.push({
        data_source_id: source.id,
        schema_name: schemaName,
        table_name: tableName,
        column_name: columnName,
        scope_type: scopeType,
        scope_id: scopeId,
        external_value: externalValue,
      });
    }

    if (departments.size) {
      const validDepartments = await prisma.department.findMany({
        where: {
          id: { in: [...departments] },
          workspace_id: req.user.workspace_id,
          workspace: { org_id: req.user.org_id },
        },
        select: { id: true },
      });
      if (validDepartments.length !== departments.size) {
        return res.status(400).json({ error: 'Row policies cannot reference another organization or workspace' });
      }
    }
    if (policyRoleIds.size) {
      const validRoles = await prisma.organizationRole.findMany({
        where: {
          id: { in: [...policyRoleIds] },
          org_id: req.user.org_id,
          scope_review_required: false,
        },
        select: { id: true },
      });
      if (validRoles.length !== policyRoleIds.size) {
        return res.status(400).json({ error: 'Row policies cannot reference an invalid organization role' });
      }
    }

    if (mode === 'MAPPED_ROW_POLICY') {
      const policiesByTable = new Map();
      for (const policy of normalizedPolicies) {
        const key = `${policy.schema_name}\u0000${policy.table_name}`;
        policiesByTable.set(key, (policiesByTable.get(key) || new Set()).add(policy.scope_type));
      }
      if (!policiesByTable.size || [...policiesByTable.values()].some((scopes) => !scopes.has('organization'))) {
        return res.status(400).json({
          error: 'Mapped row policies require an organization mapping for every configured table',
        });
      }
      for (const grant of grantRows) {
        if (!policiesByTable.has(`${grant.schema_name}\u0000${grant.table_name}`)) {
          return res.status(400).json({ error: 'Every granted table needs a row policy' });
        }
      }
    } else if (policies.length) {
      return res.status(400).json({ error: 'Row mappings are only valid for mapped row-policy sources' });
    }

    await prisma.$transaction([
      prisma.dataSourceTableGrant.deleteMany({ where: { data_source_id: source.id } }),
      prisma.dataSourceRowPolicy.deleteMany({ where: { data_source_id: source.id } }),
      ...(grantRows.length ? [prisma.dataSourceTableGrant.createMany({ data: grantRows })] : []),
      ...(columnRows.length ? [prisma.dataSourceColumnGrant.createMany({ data: columnRows })] : []),
      ...(normalizedPolicies.length
        ? [prisma.dataSourceRowPolicy.createMany({ data: normalizedPolicies })]
        : []),
      prisma.dataSource.update({
        where: { id: source.id },
        data: {
          authorization_mode: mode,
          is_active: false,
          policy_version: { increment: 1 },
        },
      }),
    ]);
    await audit.log(req, 'data_source.policy.update', { type: 'data_source', id: source.id }, {
      authorization_mode: mode,
      table_grant_count: grantRows.length,
      row_policy_count: normalizedPolicies.length,
    });
    return res.json({ updated: true, is_active: false, authorization_mode: mode });
  } catch (error) {
    return next(error);
  }
}

async function activateDataSource(req, res, next) {
  try {
    const source = await prisma.dataSource.findFirst({
      where: sourceWhere(req, req.params.id),
      select: {
        id: true,
        authorization_mode: true,
        schema_cache: true,
        schema_refreshed_at: true,
        connection_verified_at: true,
        table_grants: { select: { schema_name: true, table_name: true } },
        row_policies: { select: { schema_name: true, table_name: true, scope_type: true } },
      },
    });
    if (!source) return res.status(404).json({ error: 'Data source not found' });
    if (source.authorization_mode === 'UNCONFIGURED') {
      return res.status(409).json({ error: 'Configure an authorization policy before activation' });
    }
    if (
      !source.connection_verified_at ||
      !source.schema_refreshed_at ||
      source.schema_refreshed_at < source.connection_verified_at
    ) {
      return res.status(409).json({
        error: 'Test the connection and refresh its schema after the latest verification before activation',
      });
    }

    const schema = source.schema_cache;
    if (!schema?.tables?.length) {
      return res.status(409).json({ error: 'The source has no discovered tables or views' });
    }
    if (source.authorization_mode === 'MAPPED_ROW_POLICY') {
      const mapped = new Set(source.row_policies.map((policy) =>
        `${policy.schema_name}\u0000${policy.table_name}`));
      const scoped = new Set(source.row_policies
        .filter((policy) => policy.scope_type === 'organization')
        .map((policy) => `${policy.schema_name}\u0000${policy.table_name}`));
      if (!mapped.size || [...mapped].some((table) => !scoped.has(table))) {
        return res.status(409).json({ error: 'Every mapped table must have an organization row mapping' });
      }
      if (source.table_grants.some((grant) =>
        !mapped.has(`${grant.schema_name}\u0000${grant.table_name}`))) {
        return res.status(409).json({ error: 'Every granted table must have a row policy' });
      }
    }
    if (source.authorization_mode === 'NATIVE_RESTRICTED_SOURCE') {
      if (schema.connection?.is_superuser || schema.connection?.bypass_rls) {
        return res.status(409).json({ error: 'The database role can bypass native row-level protections' });
      }
      const resources = source.table_grants.length
        ? source.table_grants
        : schema.tables.map((table) => ({
            schema_name: table.schema || 'public',
            table_name: table.name,
          }));
      const tableMetadata = new Map(schema.tables.map((table) => [
        `${table.schema || 'public'}\u0000${table.name}`,
        table,
      ]));
      if (!resources.length || resources.some((resource) => {
        const table = tableMetadata.get(`${resource.schema_name}\u0000${resource.table_name}`);
        return !table || !(table.relation_type === 'view' || table.row_security === true);
      })) {
        return res.status(409).json({
          error: 'Native mode requires every exposed resource to be an approved view or use row-level security',
        });
      }
    }

    await prisma.dataSource.update({
      where: { id: source.id },
      data: { is_active: true, policy_version: { increment: 1 } },
    });
    await audit.log(req, 'data_source.activate', { type: 'data_source', id: source.id }, {
      authorization_mode: source.authorization_mode,
    });
    return res.json({ activated: true });
  } catch (error) {
    return next(error);
  }
}

async function deactivateDataSource(req, res, next) {
  try {
    const { count } = await prisma.dataSource.updateMany({
      where: sourceWhere(req, req.params.id),
      data: { is_active: false, policy_version: { increment: 1 } },
    });
    if (!count) return res.status(404).json({ error: 'Data source not found' });
    await audit.log(req, 'data_source.deactivate', { type: 'data_source', id: req.params.id });
    return res.json({ deactivated: true });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getDataSourcePolicy,
  updateDataSourcePolicy,
  activateDataSource,
  deactivateDataSource,
};
