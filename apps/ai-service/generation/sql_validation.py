"""Parse and validate generated PostgreSQL queries before execution."""

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.normalize_identifiers import normalize_identifiers
from sqlglot.optimizer.qualify import qualify
from sqlglot.optimizer.scope import Scope, traverse_scope
from sqlglot.schema import MappingSchema

from generation.schema_prompt import DatabaseSchema


class SqlValidationError(ValueError):
    """The generated SQL cannot be safely accepted."""


def parse_single_select(sql: str) -> exp.Select:
    """Parse one PostgreSQL SELECT without writing statements or locking clauses."""
    try:
        # sqlglot represents a semicolon with trailing comments as a separate node.
        statements = [
            statement
            for statement in sqlglot.parse(sql, read='postgres')
            if not isinstance(statement, exp.Semicolon)
        ]
    except SqlglotError as error:
        raise SqlValidationError('Generated SQL could not be parsed.') from error

    if len(statements) != 1 or not isinstance(statements[0], exp.Select):
        raise SqlValidationError('Generated SQL must be a single SELECT statement.')

    select = statements[0]
    if select.find(exp.DDL, exp.DML, exp.Into, exp.Lock, exp.Command):
        raise SqlValidationError('Generated SQL must be a read-only SELECT statement.')
    return select


def validate_generated_sql(
    sql: str, allowed_schema: DatabaseSchema, *, default_schema: str = 'public'
) -> str:
    """Return the SQL to execute, with tables and columns bound to the allowlist.

    Use trusted schema metadata for the selected data source. Unqualified table
    names refer to default_schema, independently of the connection's search path.
    """
    select = normalize_identifiers(parse_single_select(sql), dialect='postgres')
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
        return qualified.sql(dialect='postgres', unsupported_level=sqlglot.ErrorLevel.RAISE)
    except SqlglotError as error:
        raise SqlValidationError('Generated SQL has an unresolved table or column.') from error


def _check_query_shape(select: exp.Select) -> None:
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
