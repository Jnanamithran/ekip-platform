import os
from uuid import uuid4

import pytest

from data_sources.postgres import execute_read_only_query
from generation.sql_validation import SqlValidationError
from generation.tenant_sql import (
    SqlRowPolicyRule,
    SqlTableRowPolicy,
    SqlTenantScope,
    validate_tenant_sql,
)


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


def test_table_free_query_is_rejected_with_no_authorized_table():
    with pytest.raises(SqlValidationError) as exc_info:
        validate_tenant_sql('SELECT 1 AS value', SCHEMA, TENANT, default_schema='public')

    assert exc_info.value.code == 'NO_AUTHORIZED_TABLE'


def test_dedicated_source_does_not_require_external_tenant_columns():
    company_schema = {
        'tables': [{
            'schema': 'public',
            'name': 'customers',
            'columns': [{'name': 'id', 'data_type': 'integer'}],
        }],
    }

    sql, params = validate_tenant_sql(
        'SELECT id FROM customers',
        company_schema,
        TENANT,
        default_schema='public',
        policy_mode='DEDICATED_SOURCE',
    )

    assert '"public"."customers"' in sql
    assert params == ()


def test_mapped_row_policy_binds_external_values_for_each_configured_scope():
    company_schema = {
        'tables': [{
            'schema': 'public',
            'name': 'orders',
            'columns': [
                {'name': 'id', 'data_type': 'integer'},
                {'name': 'org_code', 'data_type': 'text'},
                {'name': 'division_code', 'data_type': 'text'},
            ],
        }],
    }
    policies = [SqlTableRowPolicy(
        schema_name='public',
        table_name='orders',
        rules=[
            SqlRowPolicyRule(
                column_name='org_code',
                scope_type='organization',
                values=['company-7'],
            ),
            SqlRowPolicyRule(
                column_name='division_code',
                scope_type='department',
                values=['division-a', 'division-b'],
            ),
        ],
    )]

    sql, params = validate_tenant_sql(
        'SELECT id FROM orders',
        company_schema,
        TENANT,
        default_schema='public',
        policy_mode='MAPPED_ROW_POLICY',
        row_policies=policies,
    )

    assert '"org_code" = $1' in sql
    assert '"division_code" IN ($2, $3)' in sql
    assert 'company-7' not in sql
    assert params == ('company-7', 'division-a', 'division-b')


def test_mapped_row_policy_fails_closed_for_missing_or_empty_mappings():
    company_schema = {
        'tables': [{
            'schema': 'public',
            'name': 'orders',
            'columns': [
                {'name': 'id', 'data_type': 'integer'},
                {'name': 'org_code', 'data_type': 'text'},
            ],
        }],
    }

    with pytest.raises(SqlValidationError, match='no configured row policy'):
        validate_tenant_sql(
            'SELECT id FROM orders',
            company_schema,
            TENANT,
            default_schema='public',
            policy_mode='MAPPED_ROW_POLICY',
        )

    with pytest.raises(SqlValidationError, match='incomplete row policy'):
        validate_tenant_sql(
            'SELECT id FROM orders',
            company_schema,
            TENANT,
            default_schema='public',
            policy_mode='MAPPED_ROW_POLICY',
            row_policies=[SqlTableRowPolicy(
                schema_name='public',
                table_name='orders',
                rules=[SqlRowPolicyRule(
                    column_name='org_code',
                    scope_type='organization',
                    values=[],
                )],
            )],
        )


def test_native_restricted_source_requires_a_non_bypassing_role_and_restricted_resource():
    restricted_schema = {
        'connection': {'is_superuser': False, 'bypass_rls': False},
        'tables': [{
            'schema': 'public',
            'name': 'approved_orders',
            'relation_type': 'view',
            'row_security': False,
            'columns': [{'name': 'id', 'data_type': 'integer'}],
        }],
    }

    sql, params = validate_tenant_sql(
        'SELECT id FROM approved_orders',
        restricted_schema,
        TENANT,
        default_schema='public',
        policy_mode='NATIVE_RESTRICTED_SOURCE',
    )
    assert 'WITH ' not in sql
    assert params == ()

    bypass_role_schema = {
        **restricted_schema,
        'connection': {'is_superuser': False, 'bypass_rls': True},
    }
    with pytest.raises(SqlValidationError, match='bypass native'):
        validate_tenant_sql(
            'SELECT id FROM approved_orders',
            bypass_role_schema,
            TENANT,
            default_schema='public',
            policy_mode='NATIVE_RESTRICTED_SOURCE',
        )

    unprotected_schema = {
        'connection': {'is_superuser': False, 'bypass_rls': False},
        'tables': [{
            'schema': 'public',
            'name': 'orders',
            'relation_type': 'table',
            'row_security': False,
            'columns': [{'name': 'id', 'data_type': 'integer'}],
        }],
    }
    with pytest.raises(SqlValidationError, match='without verified native restrictions'):
        validate_tenant_sql(
            'SELECT id FROM orders',
            unprotected_schema,
            TENANT,
            default_schema='public',
            policy_mode='NATIVE_RESTRICTED_SOURCE',
        )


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
