const { createHash } = require('node:crypto');
const { decryptToken } = require('../utils/integrationSecurity');
const { isSqlSourceHostAllowed } = require('../utils/sqlSourceConnection');

async function resolveSqlSource(prisma, user, sourceId, { credentials = true } = {}) {
  const { org_id, workspace_id, role_id, is_owner, role_scope_review_required } = user;
  if (!is_owner && (!role_id || role_scope_review_required)) return { status: 403 };

  const stored = await prisma.dataSource.findFirst({
    where: { id: sourceId, workspace_id, workspace: { org_id } },
    select: {
      host: true, port: true, database: true, user: true, ...(credentials && { encrypted_password: true }),
      authorization_mode: true, is_active: true, policy_version: true,
      ...(!is_owner && {
        table_grants: {
          where: { role_id, role: { org_id } },
          select: {
            schema_name: true, table_name: true, all_columns: true,
            columns: { select: { column_name: true } },
          },
        },
      }),
      row_policies: {
        select: {
          schema_name: true, table_name: true, column_name: true,
          scope_type: true, scope_id: true, external_value: true,
        },
      },
    },
  });
  if (!stored) return { status: 404 };
  if (!isSqlSourceHostAllowed(stored.host)) return { status: 403 };
  if (!stored.is_active || stored.authorization_mode === 'UNCONFIGURED') {
    return { status: 409, code: 'DATA_SOURCE_POLICY_REQUIRED' };
  }

  const grants = is_owner ? null : stored.table_grants
    .filter((table) => table.all_columns || table.columns.length)
    .map((table) => ({
      schema_name: table.schema_name,
      table_name: table.table_name,
      columns: table.all_columns ? null : table.columns.map(({ column_name }) => column_name),
    }));
  if (grants?.length === 0) return { status: 403 };

  const contextIds = {
    organization: new Set([org_id]),
    workspace: new Set([workspace_id]),
    department: new Set(user.department_ids || [user.department_id]),
    role: new Set([role_id]),
  };
  const rowPolicyMap = new Map();
  for (const policy of stored.row_policies || []) {
    const tableKey = `${policy.schema_name}\u0000${policy.table_name}`;
    if (!rowPolicyMap.has(tableKey)) {
      rowPolicyMap.set(tableKey, new Map());
    }
    const ruleKey = `${policy.column_name}\u0000${policy.scope_type}`;
    const rules = rowPolicyMap.get(tableKey);
    if (!rules.has(ruleKey)) {
      rules.set(ruleKey, {
        column_name: policy.column_name,
        scope_type: policy.scope_type,
        values: [],
      });
    }
    if (contextIds[policy.scope_type]?.has(policy.scope_id)) {
      rules.get(ruleKey).values.push(policy.external_value);
    }
  }
  const row_policies = [...rowPolicyMap.entries()].map(([key, rules]) => {
    const [schema_name, table_name] = key.split('\u0000');
    return {
      schema_name,
      table_name,
      rules: [...rules.values()],
    };
  });

  const { host, port, database, user: username, encrypted_password } = stored;
  return {
    ...(credentials && { connection: { host, port, database, user: username, password: decryptToken(encrypted_password) } }),
    grants,
    authorization_mode: stored.authorization_mode,
    policy_version: stored.policy_version,
    row_policies,
  };
}

function sortedRecords(records) {
  return records.map((record) => JSON.stringify(record)).sort();
}

function sqlHistoryAuthorization(user, sourceId, source) {
  const fingerprint = createHash('sha256').update(JSON.stringify([
    user.org_id, user.workspace_id, user.role_id, user.is_owner, user.role_scope,
    [...new Set(user.department_ids || [user.department_id])].sort(),
    source.authorization_mode, source.policy_version,
    source.grants === null ? null : sortedRecords(source.grants.map(({ schema_name, table_name, columns }) =>
      [schema_name, table_name, columns && [...columns].sort()])),
    sortedRecords(source.row_policies.map(({ schema_name, table_name, rules }) => [
      schema_name, table_name,
      sortedRecords(rules.map(({ column_name, scope_type, values }) => [column_name, scope_type, [...values].sort()])),
    ])),
  ])).digest('hex');
  return { source_id: sourceId, fingerprint };
}

function isSqlHistory(entry) {
  return entry.sql != null || entry.model === '' || Boolean(entry.sql_result?.authorization);
}

async function filterSqlHistory(prisma, user, entries) {
  const canQuery = user.is_owner || user.permissions?.includes('data:query');
  const sources = new Map();
  const visibility = await Promise.all(entries.map(async (entry) => {
    if (!isSqlHistory(entry)) return true;
    const saved = entry.sql_result?.authorization;
    if (!canQuery || typeof saved?.source_id !== 'string' || typeof saved.fingerprint !== 'string') return false;
    if (!sources.has(saved.source_id)) {
      sources.set(saved.source_id, resolveSqlSource(prisma, user, saved.source_id, { credentials: false }));
    }
    const current = await sources.get(saved.source_id);
    if (current.status || current.authorization_mode === 'NATIVE_RESTRICTED_SOURCE') return false;
    return sqlHistoryAuthorization(user, saved.source_id, current).fingerprint === saved.fingerprint;
  }));
  return entries.filter((_entry, index) => visibility[index]);
}

module.exports = { resolveSqlSource, sqlHistoryAuthorization, filterSqlHistory, isSqlHistory };
