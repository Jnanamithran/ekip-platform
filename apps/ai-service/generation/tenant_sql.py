"""Apply organization and workspace restrictions to validated PostgreSQL."""

import sqlglot
from pydantic import BaseModel, ConfigDict, field_validator
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.scope import traverse_scope

from generation.schema_prompt import DatabaseSchema
from generation.sql_validation import SqlValidationError, validate_generated_select


_TENANT_COLUMNS = ('org_id', 'workspace_id')


class SqlTenantScope(BaseModel):
    """Tenant identity supplied by the authenticated backend."""

    model_config = ConfigDict(frozen=True)

    org_id: str
    workspace_id: str

    @field_validator('org_id', 'workspace_id')
    @classmethod
    def require_id(cls, value: str) -> str:
        if not value.strip() or '\x00' in value:
            raise ValueError('Tenant identifiers must be nonempty strings without NUL characters')
        return value


def validate_tenant_sql(
    sql: str, allowed_schema: DatabaseSchema, tenant: SqlTenantScope, *, default_schema: str,
    max_rows: int | None = None, scope_schema: DatabaseSchema | None = None,
) -> tuple[str, tuple[str, ...]]:
    """Return executable SQL and its native PostgreSQL positional parameters."""
    params = (tenant.org_id, tenant.workspace_id)
    select = validate_generated_select(
        sql, allowed_schema, default_schema=default_schema, max_rows=max_rows,
    )
    if select.find(exp.Parameter, exp.Placeholder):
        raise SqlValidationError('Generated SQL cannot supply bind parameters.')
    if select.find(exp.Anonymous, exp.Operator) or any(
        data_type.this == exp.DataType.Type.USERDEFINED
        for data_type in select.find_all(exp.DataType)
    ):
        raise SqlValidationError('Generated SQL cannot use routines outside the validated query.')

    columns_by_table = {
        (table.get('schema', default_schema), table['name']): [
            column['name'] for column in table['columns']
        ]
        for table in allowed_schema['tables']
    }
    # Internal tenant predicates can use columns that the model cannot select.
    scoped_tables = {
        (table.get('schema', default_schema), table['name'])
        for table in (scope_schema if scope_schema is not None else allowed_schema)['tables']
        if {column['name'] for column in table['columns']}.issuperset(_TENANT_COLUMNS)
    }
    identifiers = {identifier.name.lower() for identifier in select.find_all(exp.Identifier)}
    tables, referenced_columns = _table_reads(select)
    ctes: list[exp.CTE] = []
    next_suffix = 0
    for key, reads in tables.items():
        table = reads[0]
        columns = columns_by_table[(table.db, table.name)]
        if (table.db, table.name) not in scoped_tables:
            raise SqlValidationError('Generated SQL references a table with no complete tenant scope.')

        name = f'_ekip_tenant_{next_suffix}'
        while name in identifiers:
            next_suffix += 1
            name = f'_ekip_tenant_{next_suffix}'
        next_suffix += 1
        cte_name = exp.to_identifier(name, quoted=True)
        projection = [column for column in columns if column in referenced_columns[key]]
        ctes.append(_restricted_cte(table, projection, cte_name))

        for read in reads:
            read.replace(exp.Table(this=cte_name.copy(), alias=read.args['alias'].copy()))

    if ctes:
        with_clause = select.args.get('with_') or exp.With(expressions=[])
        with_clause.set('expressions', ctes + with_clause.expressions)
        select.set('with_', with_clause)

    try:
        scoped_sql = select.sql(
            dialect='postgres', unsupported_level=sqlglot.ErrorLevel.RAISE, comments=False,
        )
    except (SqlglotError, RecursionError) as error:
        raise SqlValidationError('Generated SQL could not be rendered.') from error
    return scoped_sql, params if ctes else ()


def _table_reads(select: exp.Select):
    tables: dict[tuple[str, str, bool], list[exp.Table]] = {}
    columns: dict[tuple[str, str, bool], set[str]] = {}
    for scope in traverse_scope(select):
        bindings = {}
        for alias, (_, source) in scope.selected_sources.items():
            if not isinstance(source, exp.Table):
                continue
            if any(
                value for key, value in source.args.items()
                if key not in {'this', 'db', 'alias', 'only'}
            ):
                raise SqlValidationError('Generated SQL uses an unsupported table modifier.')
            key = (source.db, source.name, bool(source.args.get('only')))
            bindings[alias] = key
            tables.setdefault(key, []).append(source)
            columns.setdefault(key, set())

        for column in scope.columns:
            if column.table in bindings:
                columns[bindings[column.table]].add(column.name)
    return tables, columns


def _restricted_cte(table: exp.Table, columns: list[str], name: exp.Identifier) -> exp.CTE:
    base_table = table.copy()
    base_table.set('alias', None)
    predicates = [
        exp.EQ(
            this=exp.column(column, quoted=True),
            expression=exp.Parameter(this=exp.Literal.number(index)),
        )
        for index, column in enumerate(_TENANT_COLUMNS, start=1)
    ]
    projection = [exp.column(column, table=table.this.copy(), quoted=True) for column in columns]
    filtered_table = exp.select(*(projection or [exp.Literal.number(1)]))
    filtered_table = filtered_table.from_(base_table).where(exp.and_(*predicates))
    # Materialize each scan so joins, aggregates and user expressions see only scoped rows.
    return exp.CTE(this=filtered_table, alias=exp.TableAlias(this=name.copy()), materialized=True)
