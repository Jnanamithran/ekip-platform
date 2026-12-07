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


def enforce_row_limit(sql: str, max_rows: int) -> str:
    """Validate generated SQL and enforce a hard cap on its top-level row count."""
    select = validate_sql(sql)
    limit = select.args.get("limit")
    maximum = exp.Literal.number(max_rows)
    count = None

    if isinstance(limit, exp.Fetch):
        # PostgreSQL FETCH defaults to one row when the count is omitted.
        count = limit.args.get("count") or exp.Literal.number(1)
    elif isinstance(limit, exp.Limit):
        count = limit.expression

    if count is None or isinstance(count, exp.Null) or count == exp.var("ALL"):
        count = maximum
    elif isinstance(count, exp.Literal) and count.is_int:
        if int(count.this) > max_rows:
            count = maximum
        else:
            options = limit.args.get("limit_options")
            if not (options and options.args.get("with_ties")):
                return sql
    else:
        # PostgreSQL LEAST ignores NULL, which means unlimited in a LIMIT clause.
        count = exp.func("LEAST", count, exp.cast(maximum, "BIGINT"))

    # Replacing FETCH WITH TIES with LIMIT avoids extra rows at the boundary.
    return select.limit(count, copy=False).sql(dialect="postgres")
