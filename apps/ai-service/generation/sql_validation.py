"""Validate generated PostgreSQL queries before execution."""

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.tokens import Token, TokenType


_POSTGRES = sqlglot.Dialect.get_or_raise("postgres")
_IDENTIFIER_TOKENS = {TokenType.VAR, TokenType.IDENTIFIER}
_OBJECT_IDENTIFIER_TYPES = {
    "regclass", "regcollation", "regconfig", "regdictionary", "regnamespace",
    "regoper", "regoperator", "regproc", "regprocedure", "regrole", "regtype",
}
_BLOCKED_FUNCTIONS = {
    "current_setting", "set_config", "setseed",
    "nextval", "setval", "currval", "lastval",
    "dblink", "loread", "lowrite",
} | _OBJECT_IDENTIFIER_TYPES | {f"to_{name}" for name in _OBJECT_IDENTIFIER_TYPES}
_BLOCKED_FUNCTION_PREFIXES = (
    "dblink_", "lo_",
    "query_to_xml", "table_to_xml", "cursor_to_xml", "schema_to_xml", "database_to_xml",
)


class SqlValidationError(ValueError):
    """Raised when generated SQL fails statement validation."""


def validate_sql(sql: str) -> exp.Select:
    """Parse one PostgreSQL SELECT and reject writes and system references."""
    try:
        tokens = _POSTGRES.tokenize(sql)
        parsed = _POSTGRES.parser().parse(tokens, sql)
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

    _reject_system_identifiers(tokens)
    if select.find(exp.ObjectIdentifier) is not None:
        raise SqlValidationError("Generated SQL cannot use PostgreSQL object identifier types.")

    for function in select.find_all(exp.Func):
        names = [function.name] if isinstance(function, exp.Anonymous) else function.sql_names()
        for name in names:
            name = name.lower()
            if name in _BLOCKED_FUNCTIONS or name.startswith(_BLOCKED_FUNCTION_PREFIXES):
                raise SqlValidationError("Generated SQL cannot call restricted functions.")

    return select


def _reject_system_identifiers(tokens: list[Token]) -> None:
    # Check the original token spelling because SQLGlot can normalize names in the AST.
    for index, token in enumerate(tokens):
        if token.token_type not in _IDENTIFIER_TOKENS:
            continue

        if token.text.lower().startswith("pg_"):
            raise SqlValidationError("Generated SQL cannot reference pg_* objects.")

        if token.token_type == TokenType.IDENTIFIER and index >= 2:
            prefix, ampersand = tokens[index - 2:index]
            if (
                prefix.token_type == TokenType.VAR
                and prefix.text.lower() == "u"
                and ampersand.token_type == TokenType.AMP
                and prefix.end + 1 == ampersand.start
                and ampersand.end + 1 == token.start
            ):
                # SQLGlot does not decode PostgreSQL's U& quoted identifiers.
                raise SqlValidationError("Generated SQL cannot use Unicode-escaped identifiers.")
