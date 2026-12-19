"""Validate generated PostgreSQL queries before execution."""

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.normalize_identifiers import normalize_identifiers
from sqlglot.optimizer.qualify import qualify
from sqlglot.optimizer.scope import Scope, traverse_scope
from sqlglot.schema import MappingSchema
from sqlglot.tokens import Token, TokenType

from generation.schema_prompt import DatabaseSchema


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

    def __init__(self, message: str, *, code: str | None = None) -> None:
        super().__init__(message)
        self.code = code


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


def _apply_row_limit(select: exp.Select, max_rows: int) -> None:
    """Enforce a hard cap on the top-level row count."""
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
                return
    else:
        # PostgreSQL LEAST ignores NULL, which means unlimited in a LIMIT clause.
        count = exp.func("LEAST", count, exp.cast(maximum, "BIGINT"))

    # Replacing FETCH WITH TIES with LIMIT avoids extra rows at the boundary.
    select.limit(count, copy=False)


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


def validate_generated_sql(
    sql: str, allowed_schema: DatabaseSchema, *, default_schema: str = 'public',
    max_rows: int | None = None,
) -> str:
    """Return the SQL to execute, optionally capping its top-level row count.

    Use trusted schema metadata for the selected data source. Unqualified table
    names refer to default_schema, independently of the connection's search path.
    """
    try:
        return validate_generated_select(
            sql, allowed_schema, default_schema=default_schema, max_rows=max_rows,
        ).sql(
            dialect='postgres', unsupported_level=sqlglot.ErrorLevel.RAISE,
        )
    except (SqlglotError, RecursionError) as error:
        raise SqlValidationError('Generated SQL could not be rendered.') from error


def validate_generated_select(
    sql: str, allowed_schema: DatabaseSchema, *, default_schema: str,
    max_rows: int | None = None,
) -> exp.Select:
    """Bind the parsed SELECT to the trusted table and column allowlist."""
    select = normalize_identifiers(validate_sql(sql), dialect='postgres')
    allowed: dict[str, dict[str, dict[str, str]]] = {}
    for table in allowed_schema['tables']:
        allowed.setdefault(table.get('schema', default_schema), {})[table['name']] = {
            column['name']: 'UNKNOWN' for column in table['columns']
        }

    _check_query_shape(select)
    try:
        _bind_tables(select, allowed, default_schema)
        qualified = qualify(
            select,
            dialect='postgres',
            schema=MappingSchema(allowed, dialect='postgres', normalize=False),
            expand_alias_refs=False,
            expand_stars=False,
        )
        _check_columns(qualified, allowed)
        if max_rows is not None:
            _apply_row_limit(qualified, max_rows)
        return qualified
    except (SqlglotError, RecursionError) as error:
        raise SqlValidationError('Generated SQL has an unresolved table or column.') from error


def _check_query_shape(select: exp.Select) -> None:
    if select.find(exp.Lock):
        raise SqlValidationError('Generated SQL cannot lock rows.')

    # PostgreSQL truncates identifiers to 63 bytes before resolving names.
    identifiers = select.find_all(exp.Identifier)
    if any(len(identifier.name.encode('utf-8')) > 63 for identifier in identifiers):
        raise SqlValidationError('Generated SQL contains an overlong identifier.')

    for star in select.find_all(exp.Star):
        if (
            not isinstance(star.parent, exp.Count)
            or star.arg_key != 'this'
            or any(star.args.values())
        ):
            raise SqlValidationError('Only COUNT(*) may use a wildcard in generated SQL.')

    for join in select.find_all(exp.Join):
        if join.args.get('using') or join.args.get('method') == 'NATURAL':
            raise SqlValidationError('Generated SQL must name join columns in an ON condition.')

    if any(with_clause.args.get('recursive') for with_clause in select.find_all(exp.With)):
        raise SqlValidationError('Generated SQL cannot use recursive CTEs.')


def _bind_tables(select: exp.Select, allowed: dict, default_schema: str) -> None:
    checked_tables = set()
    for scope in traverse_scope(select):
        # A top-level scalar projection gets its data from its validated child
        # SELECTs. All nested scopes still require and validate their sources.
        scalar_projection = scope.expression is select and all(
            isinstance(projection.unalias(), exp.Subquery)
            for projection in select.expressions
        )
        if isinstance(scope.expression, exp.Select) and not scope.selected_sources and not scalar_projection:
            raise SqlValidationError(
                'Generated SQL must reference at least one authorized table in a FROM clause.',
                code='NO_AUTHORIZED_TABLE',
            )
        for node, source in scope.selected_sources.values():
            if isinstance(node, exp.Table):
                checked_tables.add(id(node))
            if isinstance(source, Scope):
                if not isinstance(source.expression, (exp.Select, exp.SetOperation)):
                    raise SqlValidationError('Generated SQL uses an unsupported relation.')
                continue

            namespace = source.db or default_schema
            if (
                not isinstance(source.this, exp.Identifier)
                or source.catalog
                or source.name not in allowed.get(namespace, {})
            ):
                raise SqlValidationError('Generated SQL references a table outside the allowlist.')
            if source.alias_column_names:
                # A positional alias can rename a column absent from the allowlist.
                raise SqlValidationError('Generated SQL cannot rename table columns by position.')
            source.set('db', exp.to_identifier(namespace, quoted=True))

    if not checked_tables:
        raise SqlValidationError(
            'Generated SQL must reference at least one authorized table in a FROM clause.',
            code='NO_AUTHORIZED_TABLE',
        )

    if any(id(table) not in checked_tables for table in select.find_all(exp.Table)):
        raise SqlValidationError('Generated SQL uses an unresolved table reference.')


def _check_columns(select: exp.Select, allowed: dict) -> None:
    if select.find(exp.TableColumn):
        raise SqlValidationError('Generated SQL cannot reference an entire row.')

    checked_columns = set()
    for scope in traverse_scope(select):
        for column in scope.columns:
            binding = scope.selected_sources.get(column.table)
            if binding is None:
                # A correlated reference is also visited in its enclosing scope.
                continue
            _, source = binding
            columns = (
                source.expression.named_selects if isinstance(source, Scope)
                else allowed[source.db][source.name]
            )
            if column.db or column.catalog or column.name not in columns:
                raise SqlValidationError('Generated SQL references a column outside the allowlist.')
            checked_columns.add(id(column))

        # A bare ORDER BY name can refer to an output column of this SELECT.
        order = scope.expression.args.get('order')
        if order:
            for item in order.expressions:
                column = item.this
                if (
                    isinstance(column, exp.Column)
                    and not column.table
                    and column.name in scope.expression.named_selects
                ):
                    checked_columns.add(id(column))

    if any(id(column) not in checked_columns for column in select.find_all(exp.Column)):
        raise SqlValidationError('Generated SQL references a column outside the allowlist.')
