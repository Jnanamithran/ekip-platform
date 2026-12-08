"""Live tests for read-only SQL execution against EKIP_SCHEMA_TEST_DSN."""

import os
from uuid import uuid4

import psycopg
import pytest
from psycopg import errors, sql

from data_sources.postgres import SqlExecutionError, execute_read_only_query


@pytest.fixture
def dsn():
    dsn = os.getenv("EKIP_SCHEMA_TEST_DSN")
    if not dsn:
        pytest.skip("Set EKIP_SCHEMA_TEST_DSN to run the PostgreSQL integration test")
    return dsn


def test_statement_timeout_cancels_a_long_query(dsn):
    with pytest.raises(SqlExecutionError, match="statement timeout") as exc_info:
        execute_read_only_query(dsn, "SELECT pg_sleep(2)", statement_timeout_ms=100)

    assert isinstance(exc_info.value.__cause__, errors.QueryCanceled)
    assert execute_read_only_query(
        dsn,
        "SELECT current_setting('statement_timeout') AS timeout, DATE '2026-01-02' AS day",
        statement_timeout_ms=500,
    ) == [{"timeout": "500ms", "day": "2026-01-02"}]


def test_read_only_transaction_rejects_writes_from_a_select(dsn):
    schema_name = f"ekip_read_only_{uuid4().hex}"
    namespace = sql.Identifier(schema_name)
    table = sql.Identifier(schema_name, "items")
    write_function = sql.Identifier(schema_name, "write_item")

    with psycopg.connect(dsn, autocommit=True) as connection:
        connection.execute(sql.SQL("CREATE SCHEMA {}").format(namespace))
        try:
            connection.execute(sql.SQL("CREATE TABLE {} (id integer)").format(table))
            connection.execute(sql.SQL("""
                CREATE FUNCTION {}() RETURNS integer LANGUAGE SQL AS $$
                    INSERT INTO {} VALUES (1) RETURNING id
                $$
            """).format(write_function, table))

            with pytest.raises(SqlExecutionError, match="read-only transaction") as exc_info:
                execute_read_only_query(
                    dsn,
                    sql.SQL("SELECT {}()").format(write_function).as_string(connection),
                    statement_timeout_ms=5_000,
                )

            assert isinstance(exc_info.value.__cause__, errors.ReadOnlySqlTransaction)
            assert connection.execute(sql.SQL("SELECT id FROM {}").format(table)).fetchall() == []
        finally:
            connection.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(namespace))
