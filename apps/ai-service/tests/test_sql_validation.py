import pytest
from sqlglot import exp

from generation.sql_validation import (
    SqlValidationError,
    validate_generated_sql,
    validate_sql,
)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT 1",
        "/* leading comment */ select id from orders; -- trailing comment",
        "SELECT 'a;b', $$c;d$$",
        "WITH recent AS (SELECT id FROM orders) SELECT * FROM recent",
        "SELECT id FROM orders WHERE EXISTS (SELECT 1 FROM customers)",
        "SELECT COUNT(*), SUM(total), LOWER(MAX(status)) FROM orders",
        "SELECT current_setting, order_pg_code FROM orders",
        "SELECT 'pg_class', $$set_config()$$, 'lo_import()' /* pg_catalog */",
        "WITH dblink(id) AS (SELECT 1) SELECT id FROM dblink",
        'SELECT u & "flags" FROM orders',
    ],
)
def test_accepts_a_single_select(sql):
    assert isinstance(validate_sql(sql), exp.Select)


@pytest.mark.parametrize(
    "sql",
    [
        "",
        "-- comment only",
        "SELECT 1; SELECT 2",
        "SELECT 1; /* comment */ SELECT 2",
        "SELECT 1; DELETE FROM orders",
        "CREATE TABLE orders (id integer)",
        "ALTER TABLE orders ADD COLUMN note text",
        "DROP TABLE orders",
        "INSERT INTO orders VALUES (1)",
        "UPDATE orders SET id = 1",
        "DELETE FROM orders",
        "TRUNCATE TABLE orders",
        "COPY orders TO STDOUT",
        "SELECT 1 UNION SELECT 2",
    ],
)
def test_rejects_input_without_exactly_one_select(sql):
    with pytest.raises(SqlValidationError, match="exactly one SELECT"):
        validate_sql(sql)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT id INTO copied_orders FROM orders",
        "WITH changed AS (INSERT INTO orders VALUES (1) RETURNING id) SELECT * FROM changed",
        "WITH changed AS (UPDATE orders SET id = 1 RETURNING id) SELECT * FROM changed",
        "WITH changed AS (DELETE FROM orders RETURNING id) SELECT * FROM changed",
    ],
)
def test_rejects_writes_inside_select(sql):
    with pytest.raises(SqlValidationError, match="write or command"):
        validate_sql(sql)


@pytest.mark.parametrize("sql", ["SELECT * FROM", "SELECT 'unterminated"])
def test_rejects_invalid_sql(sql):
    with pytest.raises(SqlValidationError, match="could not be parsed"):
        validate_sql(sql)


@pytest.mark.parametrize(
    ("clause", "expected_clause"),
    [
        ("", " LIMIT 3"),
        (" LIMIT ALL", " LIMIT 3"),
        (" LIMIT NULL", " LIMIT 3"),
        (" LIMIT 20 OFFSET 1", " LIMIT 3 OFFSET 1"),
        (" LIMIT 3", " LIMIT 3"),
        (" limit 2; -- already capped", " LIMIT 2"),
        (" LIMIT 0", " LIMIT 0"),
        (" LIMIT (1 + 1)", " LIMIT LEAST((1 + 1), CAST(3 AS BIGINT))"),
        (" LIMIT -1", " LIMIT LEAST(-1, CAST(3 AS BIGINT))"),
        (" FETCH FIRST 20 ROWS ONLY", " LIMIT 3"),
        (" OFFSET 1 ROWS FETCH NEXT ROW ONLY", " OFFSET 1 FETCH NEXT ROWS ONLY"),
        (" FETCH FIRST 2 ROWS WITH TIES", " LIMIT 2"),
        (" FETCH FIRST 20 ROWS WITH TIES", " LIMIT 3"),
    ],
)
def test_enforces_top_level_row_limit(allowed_schema, clause, expected_clause):
    select = "SELECT id FROM orders ORDER BY id"
    original = validate_generated_sql(select, allowed_schema, default_schema='sales')
    capped = validate_generated_sql(select + clause, allowed_schema, default_schema='sales', max_rows=3)
    assert capped == original + expected_clause


def test_leaves_nested_limits_in_place(allowed_schema):
    select = "WITH recent AS (SELECT id FROM orders LIMIT 7) SELECT id FROM recent"
    original = validate_generated_sql(select, allowed_schema, default_schema='sales')
    capped = validate_generated_sql(select, allowed_schema, default_schema='sales', max_rows=3)
    assert capped == original + " LIMIT 3"


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM pg_class",
        'SELECT relname FROM "PG_Catalog"."PG_Class"',
        "SELECT pg_type FROM orders",
        "SELECT pg_typeof(id) FROM orders",
        "SELECT id FROM orders WHERE EXISTS (SELECT 1 FROM pg_class)",
        "WITH sample AS (SELECT relname FROM pg_class) SELECT * FROM sample",
        "SELECT pg_catalog.count(*) FROM orders",
    ],
)
def test_rejects_pg_prefixed_references(sql):
    with pytest.raises(SqlValidationError, match=r"pg_\* objects"):
        validate_sql(sql)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT SET_CONFIG()",
        'SELECT public."current_setting" /* comment */ ()',
        "SELECT * FROM public.dblink()",
        "SELECT public.dblink_connect()",
        "SELECT lo_import()",
        "SELECT lowrite()",
        "SELECT COALESCE(nextval(), 0)",
        "SELECT setval()",
        "SELECT query_to_xml()",
        "SELECT database_to_xmlschema()",
        "SELECT to_regclass()",
        "SELECT regclass('orders')",
    ],
)
def test_rejects_restricted_functions(sql):
    with pytest.raises(SqlValidationError, match="restricted functions"):
        validate_sql(sql)


def test_rejects_postgres_object_identifier_casts():
    with pytest.raises(SqlValidationError, match="object identifier types"):
        validate_sql("SELECT 'orders'::regclass")


def test_rejects_unicode_escaped_identifiers():
    with pytest.raises(SqlValidationError, match="Unicode-escaped identifiers"):
        validate_sql(r'SELECT U&"order\005fcode" FROM orders')


@pytest.fixture
def allowed_schema():
    return {'tables': [
        {'schema': 'sales', 'name': 'orders', 'columns': [
            {'name': 'id', 'data_type': 'integer'},
            {'name': 'customer_id', 'data_type': 'integer'},
        ]},
        {'schema': 'sales', 'name': 'customers', 'columns': [
            {'name': 'id', 'data_type': 'integer'},
            {'name': 'name', 'data_type': 'text'},
        ]},
        {'schema': 'sales', 'name': 'totals', 'columns': []},
        {'schema': 'Sales Reports', 'name': 'Daily Totals', 'columns': [
            {'name': 'Gross Total', 'data_type': 'numeric'},
        ]},
    ]}


@pytest.mark.parametrize('sql', [
    'SELECT ID FROM ORDERS',
    'SELECT sales.orders.id FROM sales.orders',
    'SELECT COUNT(*) FROM totals',
    'SELECT COUNT(*) FROM orders GROUP BY customer_id ORDER BY customer_id',
    'SELECT o.id, c.name FROM orders o JOIN customers c ON o.customer_id = c.id',
    'SELECT id AS reference FROM orders WHERE customer_id = 1 ORDER BY reference',
    'SELECT q.reference FROM (SELECT id AS reference FROM orders) q',
    'WITH selected(reference) AS (SELECT id FROM orders) SELECT reference FROM selected',
    'WITH orders AS (SELECT name FROM customers) SELECT name FROM orders',
    'SELECT o.id FROM orders o WHERE EXISTS (SELECT 1 FROM customers c WHERE c.id = o.customer_id)',
    'SELECT (SELECT COUNT(*) FROM customers) AS customer_count',
    'SELECT "Gross Total" FROM "Sales Reports"."Daily Totals"',
])
def test_allows_queries_with_only_allowed_references(sql, allowed_schema):
    validated_sql = validate_generated_sql(sql, allowed_schema, default_schema='sales')

    assert isinstance(validate_sql(validated_sql), exp.Select)


def test_binds_unqualified_tables_and_columns_in_the_returned_sql(allowed_schema):
    validated_sql = validate_generated_sql(
        'SELECT ID FROM ORDERS', allowed_schema, default_schema='sales'
    )

    assert validated_sql == 'SELECT "orders"."id" AS "id" FROM "sales"."orders" AS "orders"'


def test_defaults_to_public_for_schema_entries_without_a_namespace():
    allowed_schema = {'tables': [
        {'name': 'orders', 'columns': [{'name': 'id', 'data_type': 'integer'}]},
    ]}

    validated_sql = validate_generated_sql('SELECT id FROM orders', allowed_schema)

    assert '"public"."orders"' in validated_sql


@pytest.mark.parametrize('sql', [
    'SELECT id FROM invoices',
    'SELECT id FROM archive.orders',
    'SELECT id FROM another_database.sales.orders',
    'SELECT id FROM "Sales".orders',
    'SELECT id FROM orders JOIN invoices ON orders.id = invoices.id',
    'SELECT id FROM orders WHERE EXISTS (SELECT 1 FROM invoices)',
    'SELECT (SELECT COUNT(*) FROM invoices) AS invoice_count',
    'WITH lookup AS (SELECT id FROM invoices) SELECT id FROM lookup',
    'WITH unused AS (SELECT id FROM invoices) SELECT id FROM orders',
    'WITH selected AS (SELECT id FROM orders) SELECT id FROM archive.selected',
    'SELECT internal_note FROM orders',
    'SELECT o.internal_note FROM orders o',
    'SELECT id FROM orders WHERE internal_note IS NULL',
    'SELECT id FROM orders ORDER BY internal_note',
    'SELECT id FROM orders GROUP BY internal_note',
    'SELECT id FROM orders GROUP BY id HAVING COUNT(internal_note) > 0',
    'SELECT id AS internal_note FROM orders ORDER BY LOWER(internal_note)',
    'SELECT id AS internal_note FROM orders GROUP BY internal_note',
    'SELECT id AS internal_note FROM orders OFFSET internal_note',
    'SELECT o.name FROM orders o JOIN customers c ON o.customer_id = c.id',
    'SELECT o.id FROM orders o JOIN customers c ON o.internal_note = c.id',
    'SELECT id FROM orders JOIN customers ON orders.customer_id = customers.id',
    'SELECT q.internal_note FROM (SELECT id FROM orders) q',
    'WITH q AS (SELECT internal_note AS id FROM orders) SELECT id FROM q',
    'SELECT o.id FROM orders o '
    'WHERE EXISTS (SELECT 1 FROM customers c WHERE c.id = o.internal_note)',
    'SELECT archive.orders.id FROM sales.orders',
    'SELECT "ID" FROM orders',
    'SELECT totals.id FROM totals',
    'SELECT * FROM orders',
    'SELECT orders.* FROM orders',
    'SELECT COUNT(orders.*) FROM orders',
    'SELECT COUNT(*) FILTER (WHERE internal_note IS NULL) FROM orders',
    'SELECT id FROM (SELECT id FROM orders UNION ALL SELECT id FROM invoices) combined',
    'SELECT orders FROM orders',
    'SELECT row_to_json(o) FROM orders o',
    'SELECT o.id FROM orders o(id)',
    'SELECT id FROM orders FOR UPDATE',
    'SELECT orders.id FROM orders NATURAL JOIN customers',
    'SELECT orders.id FROM orders JOIN customers USING (internal_note)',
])
def test_rejects_disallowed_or_unresolved_references(sql, allowed_schema):
    with pytest.raises(SqlValidationError):
        validate_generated_sql(sql, allowed_schema, default_schema='sales')


def test_requires_a_schema_for_tables_outside_the_configured_default(allowed_schema):
    with pytest.raises(SqlValidationError):
        validate_generated_sql('SELECT id FROM orders', allowed_schema)


def test_empty_allowlist_rejects_table_access():
    with pytest.raises(SqlValidationError):
        validate_generated_sql('SELECT COUNT(*) FROM orders', {'tables': []})


@pytest.mark.parametrize(
    'sql',
    [
        'SELECT 200',
        "SELECT 'This' AS answer",
        'SELECT 1 + 1',
        'WITH x AS (SELECT 1 AS val) SELECT val FROM x',
        'SELECT q.a FROM (SELECT 1 AS a) q',
        'SELECT id FROM orders WHERE EXISTS (SELECT 1)',
        'SELECT (SELECT 1) AS value',
    ],
)
def test_rejects_tableless_select_queries_with_error_code(sql, allowed_schema):
    with pytest.raises(SqlValidationError) as exc_info:
        validate_generated_sql(sql, allowed_schema, default_schema='sales')

    assert exc_info.value.code == 'NO_AUTHORIZED_TABLE'
