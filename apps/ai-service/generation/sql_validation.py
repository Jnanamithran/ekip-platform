"""Validate the statement shape of generated PostgreSQL queries."""

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError


class SqlValidationError(ValueError):
    """Raised when generated SQL fails statement validation."""


def validate_sql(sql: str) -> exp.Select:
    """Parse and return a single PostgreSQL SELECT with no nested writes."""
    try:
        parsed = sqlglot.parse(sql, read="postgres")
    except (SqlglotError, RecursionError) as exc:
        raise SqlValidationError("Generated SQL could not be parsed.") from exc

    # SQLGlot emits placeholders for empty statements and comments after semicolons.
    statements = [
        node for node in parsed if node is not None and not isinstance(node, exp.Semicolon)
    ]
    if len(statements) != 1 or not isinstance(statements[0], exp.Select):
        raise SqlValidationError("Generated SQL must contain exactly one SELECT statement.")

    select = statements[0]
    # A SELECT can contain a write in a CTE or create a table with SELECT INTO.
    if select.find(exp.DDL, exp.DML, exp.Into, exp.Command) is not None:
        raise SqlValidationError("Generated SQL must not contain a write or command.")

    return select
