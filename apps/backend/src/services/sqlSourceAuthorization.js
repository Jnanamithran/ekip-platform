const { decryptToken } = require('../utils/integrationSecurity');

async function resolveSqlSource(prisma, user, sourceId) {
  const { org_id, workspace_id, role_id, is_owner, role_scope_review_required } = user;
  if (!is_owner && (!role_id || role_scope_review_required)) return { status: 403 };

  const stored = await prisma.dataSource.findFirst({
    where: { id: sourceId, workspace_id, workspace: { org_id } },
    select: {
      host: true, port: true, database: true, user: true, encrypted_password: true,
      ...(!is_owner && {
        table_grants: {
          where: { role_id, role: { org_id } },
          select: {
            schema_name: true, table_name: true, all_columns: true,
            columns: { select: { column_name: true } },
          },
        },
      }),
    },
  });
  if (!stored) return { status: 404 };

  const grants = is_owner ? null : stored.table_grants
    .filter((table) => table.all_columns || table.columns.length)
    .map((table) => ({
      schema_name: table.schema_name,
      table_name: table.table_name,
      columns: table.all_columns ? null : table.columns.map(({ column_name }) => column_name),
    }));
  if (grants?.length === 0) return { status: 403 };

  const { host, port, database, user: username, encrypted_password } = stored;
  return {
    connection: { host, port, database, user: username, password: decryptToken(encrypted_password) },
    grants,
  };
}

module.exports = { resolveSqlSource };
