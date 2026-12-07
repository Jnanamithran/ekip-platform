import pytest
from sqlglot import exp

from generation.sql_validation import SqlValidationError, enforce_row_limit, validate_sql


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
        (" limit 2; -- keep the original SQL", " limit 2; -- keep the original SQL"),
        (" LIMIT 0", " LIMIT 0"),
        (" LIMIT (1 + 1)", " LIMIT LEAST((1 + 1), CAST(3 AS BIGINT))"),
        (" LIMIT -1", " LIMIT LEAST(-1, CAST(3 AS BIGINT))"),
        (" FETCH FIRST 20 ROWS ONLY", " LIMIT 3"),
        (" OFFSET 1 ROWS FETCH NEXT ROW ONLY", " OFFSET 1 ROWS FETCH NEXT ROW ONLY"),
        (" FETCH FIRST 2 ROWS WITH TIES", " LIMIT 2"),
        (" FETCH FIRST 20 ROWS WITH TIES", " LIMIT 3"),
    ],
)
def test_enforces_top_level_row_limit(clause, expected_clause):
    select = "SELECT id FROM orders ORDER BY id"
    assert enforce_row_limit(select + clause, 3) == select + expected_clause


def test_leaves_nested_limits_in_place():
    select = "WITH recent AS (SELECT id FROM orders LIMIT 7) SELECT id FROM recent"
    assert enforce_row_limit(select + "; -- end", 3) == select + " LIMIT 3"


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
