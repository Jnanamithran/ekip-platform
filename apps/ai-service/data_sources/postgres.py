"""Execute generated queries against PostgreSQL."""

from dataclasses import dataclass

import psycopg
from psycopg import RawCursor
from psycopg.rows import dict_row
from pydantic import JsonValue
from pydantic_core import to_jsonable_python


class SqlExecutionError(Exception):
    """A rejected query with a database diagnostic suitable to share with the model."""


@dataclass(frozen=True)
class SqlQueryResult:
    columns: list[str]
    rows: list[dict[str, JsonValue]]


def execute_read_only_query(
    dsn: str, sql: str, params: tuple[str, ...] = (), *, statement_timeout_ms: int,
) -> list[dict[str, JsonValue]]:
    """Return only the rows for callers that do not need result metadata."""
    return execute_read_only_result(dsn, sql, params, statement_timeout_ms=statement_timeout_ms).rows


def execute_read_only_result(
    dsn: str, sql: str, params: tuple[str, ...] = (), *, statement_timeout_ms: int,
) -> SqlQueryResult:
    """Execute one statement in a fresh, time-limited, read-only transaction."""
    if statement_timeout_ms <= 0:
        raise ValueError("statement_timeout_ms must be positive")

    try:
        with psycopg.connect(dsn, autocommit=True, row_factory=dict_row) as connection:
            with connection.transaction(force_rollback=True):
                connection.execute("SET TRANSACTION READ ONLY")
                connection.execute("SET LOCAL search_path TO pg_catalog")
                connection.execute(
                    "SELECT pg_catalog.set_config('statement_timeout', %s, true)",
                    (f"{statement_timeout_ms}ms",),
                )
                # Use native $1, $2 binds and the single-statement extended protocol.
                with RawCursor(connection, row_factory=dict_row) as cursor:
                    cursor.execute(sql, params, prepare=True)
                    columns = [column.name for column in cursor.description or ()]
                    rows = cursor.fetchall()
    except psycopg.Error as error:
        raise SqlExecutionError(error.diag.message_primary or "PostgreSQL query failed") from error

    return SqlQueryResult(columns, to_jsonable_python(rows, bytes_mode="base64", fallback=str))
