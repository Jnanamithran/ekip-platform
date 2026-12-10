// Check the roles available through inheritance or SET ROLE. PostgreSQL
// versions before 16 allowed SET ROLE through any membership.
const WRITE_PRIVILEGES_QUERY = `
  WITH available_roles AS (
    SELECT oid, rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication
    FROM pg_catalog.pg_roles
    WHERE rolname = current_user
      OR pg_catalog.pg_has_role(oid, 'USAGE')
      OR pg_catalog.pg_has_role(oid, CASE
        WHEN pg_catalog.current_setting('server_version_num')::integer >= 160000 THEN 'SET'
        ELSE 'MEMBER'
      END)
  )
  SELECT EXISTS (
    SELECT 1 FROM available_roles AS role
    WHERE role.rolsuper OR role.rolcreaterole OR role.rolcreatedb OR role.rolreplication
      OR role.rolname IN ('pg_write_all_data', 'pg_write_server_files', 'pg_execute_server_program', 'pg_maintain')
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_database AS db
        WHERE db.datname = pg_catalog.current_database()
          AND (db.datdba = role.oid OR pg_catalog.has_database_privilege(role.oid, db.oid, 'CREATE'))
      )
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace AS schema
        WHERE schema.nspowner = role.oid
          OR pg_catalog.has_schema_privilege(role.oid, schema.oid, 'CREATE')
      )
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class AS relation
        -- Updating pg_settings can change session settings, not stored data.
        WHERE relation.oid <> 'pg_catalog.pg_settings'::pg_catalog.regclass
          AND CASE
          WHEN relation.relkind = 'S' THEN relation.relowner = role.oid
            OR pg_catalog.has_sequence_privilege(role.oid, relation.oid, 'USAGE, UPDATE')
          WHEN relation.relkind IN ('r', 'p', 'v', 'm', 'f') THEN relation.relowner = role.oid
            OR pg_catalog.has_table_privilege(role.oid, relation.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER')
            OR pg_catalog.has_any_column_privilege(role.oid, relation.oid, 'INSERT, UPDATE')
            OR CASE WHEN pg_catalog.current_setting('server_version_num')::integer >= 170000
              THEN pg_catalog.has_table_privilege(role.oid, relation.oid, 'MAINTAIN')
              ELSE false
            END
          ELSE false
        END
      )
  ) AS can_write
`;

async function hasPostgresWritePrivileges(client) {
  const { rows } = await client.query(WRITE_PRIVILEGES_QUERY);
  const canWrite = rows[0]?.can_write;
  if (typeof canWrite !== 'boolean') throw new Error('Could not verify PostgreSQL role privileges');
  return canWrite;
}

async function hasPostgresRlsBypassPrivileges(client) {
  const { rows } = await client.query(`
    SELECT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_roles AS role
      WHERE (role.rolsuper OR role.rolbypassrls)
        AND (
          role.rolname = current_user
          OR pg_catalog.pg_has_role(role.oid, 'USAGE')
          OR pg_catalog.pg_has_role(role.oid, CASE
            WHEN pg_catalog.current_setting('server_version_num')::integer >= 160000
              THEN 'SET'
            ELSE 'MEMBER'
          END)
        )
    ) AS can_bypass_rls
  `);
  const canBypass = rows[0]?.can_bypass_rls;
  if (typeof canBypass !== 'boolean') {
    throw new Error('Could not verify PostgreSQL row-level security privileges');
  }
  return canBypass;
}

module.exports = { hasPostgresWritePrivileges, hasPostgresRlsBypassPrivileges };
