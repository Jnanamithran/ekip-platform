import os
from uuid import uuid4

import pytest

from data_sources.postgres import execute_read_only_query
from generation.sql_validation import SqlValidationError
from generation.tenant_sql import SqlTenantScope, validate_tenant_sql


TENANT = SqlTenantScope(org_id="org'1", workspace_id='workspace-1')
TENANT_COLUMNS = [
    {'name': 'org_id', 'data_type': 'text'},
    {'name': 'workspace_id', 'data_type': 'text'},
]
SCHEMA = {'tables': [
    {'name': 'orders', 'columns': [{'name': 'id', 'data_type': 'integer'}, *TENANT_COLUMNS]},
    {'name': 'notes', 'columns': [
        {'name': 'order_id', 'data_type': 'integer'},
        {'name': 'note', 'data_type': 'text'},
        *TENANT_COLUMNS,
    ]},
    {'name': 'legacy', 'columns': TENANT_COLUMNS[:1]},
]}


@pytest.mark.parametrize('sql', [
    'SELECT COUNT(*) FROM legacy',
    'SELECT id FROM orders WHERE EXISTS (SELECT 1 FROM legacy)',
    'SELECT id FROM orders WHERE org_id = $1',
    'SELECT id FROM orders TABLESAMPLE SYSTEM (25)',
    'SELECT custom_total() FROM orders',
    'SELECT CAST(id AS custom_type) FROM orders',
])
def test_rejects_sql_that_cannot_be_tenant_scoped(sql):
    with pytest.raises(SqlValidationError):
        validate_tenant_sql(sql, SCHEMA, TENANT, default_schema='public')


def test_table_free_query_has_no_bind_parameters():
    sql, params = validate_tenant_sql('SELECT 1 AS value', SCHEMA, TENANT, default_schema='public')

    assert sql == 'SELECT 1 AS "value"'
    assert params == ()


@pytest.fixture(scope='module')
def postgres():
    dsn = os.getenv('EKIP_SCHEMA_TEST_DSN')
    if not dsn:
        pytest.skip('Set EKIP_SCHEMA_TEST_DSN to run the PostgreSQL tenant tests')
    import psycopg
    from psycopg import sql

    schema = f'ekip_tenant_{uuid4().hex}'
    namespace = sql.Identifier(schema)
    with psycopg.connect(dsn, autocommit=True) as connection:
        connection.execute(sql.SQL('CREATE SCHEMA {}').format(namespace))
        try:
            connection.execute(sql.SQL('SET search_path TO {}').format(namespace))
            connection.execute("""
                CREATE TABLE orders (id integer, org_id text, workspace_id text);
                CREATE TABLE notes (order_id integer, note text, org_id text, workspace_id text);
                INSERT INTO orders VALUES
                    (1, 'org''1', 'workspace-1'),
                    (2, 'org''1', 'workspace-2'),
                    (3, 'org-2', 'workspace-1'),
                    (4, NULL, 'workspace-1');
                INSERT INTO notes VALUES
                    (1, 'visible', 'org''1', 'workspace-1'),
                    (1, 'other workspace', 'org''1', 'workspace-2'),
                    (1, 'other organization', 'org-2', 'workspace-1');
            """)
            yield dsn, schema
        finally:
            connection.execute(sql.SQL('DROP SCHEMA {} CASCADE').format(namespace))


@pytest.mark.parametrize(('generated_sql', 'expected'), [
    ('SELECT id FROM orders ORDER BY id', [(1,)]),
    ('SELECT COUNT(*) AS total FROM orders', [(1,)]),
    ("SELECT id FROM orders WHERE org_id = 'org-2' OR id > 0 ORDER BY id", [(1,)]),
    ("SELECT id FROM orders WHERE workspace_id = 'workspace-2'", []),
    ('SELECT o.id, n.note FROM orders o LEFT JOIN notes n ON n.order_id = o.id', [(1, 'visible')]),
    ('SELECT o.id FROM orders o WHERE EXISTS (SELECT 1 FROM notes n WHERE n.order_id = o.id)', [(1,)]),
    ("SELECT (SELECT COUNT(*) FROM notes) AS note_count", [(1,)]),
    (
        'WITH _ekip_tenant_0 AS (SELECT id FROM orders) '
        'SELECT id FROM (SELECT id FROM _ekip_tenant_0 UNION ALL SELECT order_id FROM notes) reads',
        [(1,), (1,)],
    ),
])
def test_postgres_reads_only_the_authenticated_tenant(postgres, generated_sql, expected):
    dsn, schema = postgres
    sql, params = validate_tenant_sql(generated_sql, SCHEMA, TENANT, default_schema=schema, max_rows=2)

    assert TENANT.org_id not in sql
    assert params == (TENANT.org_id, TENANT.workspace_id)
    rows = execute_read_only_query(dsn, sql, params, statement_timeout_ms=5_000)
    assert [tuple(row.values()) for row in rows] == expected
