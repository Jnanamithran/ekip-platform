import pytest
from sqlglot import exp

from generation.sql_validation import SqlValidationError, validate_sql


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT 1",
        "/* leading comment */ select id from orders; -- trailing comment",
        "SELECT 'a;b', $$c;d$$",
        "WITH recent AS (SELECT id FROM orders) SELECT * FROM recent",
        "SELECT id FROM orders WHERE EXISTS (SELECT 1 FROM customers)",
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
