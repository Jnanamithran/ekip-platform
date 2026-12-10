WITH source_tables AS (
    SELECT relation.oid AS table_id, info.table_schema, info.table_name,
        relation.relkind, relation.relrowsecurity
    FROM information_schema.tables AS info
    JOIN pg_catalog.pg_namespace AS ns ON ns.nspname = info.table_schema
    JOIN pg_catalog.pg_class AS relation
        ON relation.relnamespace = ns.oid AND relation.relname = info.table_name
    WHERE info.table_type IN ('BASE TABLE', 'FOREIGN', 'VIEW')
        AND info.table_schema <> 'information_schema'
        AND pg_catalog.left(info.table_schema, 3) <> 'pg_'
        AND pg_catalog.has_schema_privilege(ns.oid, 'USAGE')
), source_columns AS (
    SELECT source.table_id,
        info.column_name,
        info.ordinal_position,
        pg_catalog.format_type(attribute.atttypid, attribute.atttypmod) AS data_type,
        info.is_nullable = 'YES' AS nullable
    FROM source_tables AS source
    JOIN information_schema.columns AS info
        ON info.table_schema = source.table_schema AND info.table_name = source.table_name
    JOIN pg_catalog.pg_attribute AS attribute
        ON attribute.attrelid = source.table_id AND attribute.attnum = info.ordinal_position
), columns_by_table AS (
    SELECT table_id, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'name', column_name,
        'data_type', data_type,
        'nullable', nullable
    ) ORDER BY ordinal_position) AS columns
    FROM source_columns
    GROUP BY table_id
), foreign_keys AS (
    -- information_schema.referential_constraints hides keys from SELECT-only roles.
    -- Pair the catalog's column arrays by position and require visibility of the entire key.
    SELECT fk.conrelid AS table_id, fk.conname AS name,
        pg_catalog.jsonb_agg(source.column_name ORDER BY key_column.position) AS columns,
        target_table.table_schema AS referenced_schema,
        target_table.table_name AS referenced_table,
        pg_catalog.jsonb_agg(target.column_name ORDER BY key_column.position) AS referenced_columns
    FROM pg_catalog.pg_constraint AS fk
    JOIN source_tables AS target_table ON target_table.table_id = fk.confrelid
    CROSS JOIN LATERAL pg_catalog.generate_subscripts(fk.conkey, 1) AS key_column(position)
    JOIN source_columns AS source
        ON source.table_id = fk.conrelid AND source.ordinal_position = fk.conkey[key_column.position]
    JOIN source_columns AS target
        ON target.table_id = fk.confrelid AND target.ordinal_position = fk.confkey[key_column.position]
    WHERE fk.contype = 'f'
    GROUP BY fk.oid, fk.conrelid, fk.conname, target_table.table_schema, target_table.table_name,
        pg_catalog.cardinality(fk.conkey)
    HAVING pg_catalog.count(*) = pg_catalog.cardinality(fk.conkey)
), foreign_keys_by_table AS (
    SELECT table_id, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'name', name,
        'columns', columns,
        'referenced_schema', referenced_schema,
        'referenced_table', referenced_table,
        'referenced_columns', referenced_columns
    ) ORDER BY name) AS foreign_keys
    FROM foreign_keys
    GROUP BY table_id
)
SELECT pg_catalog.jsonb_build_object(
    'tables', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'schema', source.table_schema,
        'name', source.table_name,
        'relation_type', CASE source.relkind
            WHEN 'v' THEN 'view'
            WHEN 'm' THEN 'materialized_view'
            WHEN 'f' THEN 'foreign_table'
            ELSE 'table'
        END,
        'row_security', source.relrowsecurity,
        'columns', coalesce(columns_by_table.columns, '[]'::jsonb),
        'foreign_keys', coalesce(foreign_keys_by_table.foreign_keys, '[]'::jsonb)
    ) ORDER BY source.table_schema, source.table_name), '[]'::jsonb),
    'connection', (
        SELECT pg_catalog.jsonb_build_object(
            'is_superuser', role.rolsuper,
            'bypass_rls', role.rolbypassrls
        )
        FROM pg_catalog.pg_roles AS role
        WHERE role.rolname = CURRENT_USER
    )
)::text
FROM source_tables AS source
LEFT JOIN columns_by_table USING (table_id)
LEFT JOIN foreign_keys_by_table USING (table_id);
