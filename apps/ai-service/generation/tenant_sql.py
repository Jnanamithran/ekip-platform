"""Apply configured external row policies to validated PostgreSQL queries."""

import sqlglot
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.scope import traverse_scope

from generation.schema_prompt import DatabaseSchema
from generation.sql_validation import SqlValidationError, validate_generated_select


_LEGACY_TENANT_COLUMNS = ('org_id', 'workspace_id')
_VALID_POLICY_MODES = {
    'DEDICATED_SOURCE',
    'MAPPED_ROW_POLICY',
    'NATIVE_RESTRICTED_SOURCE',
    'LEGACY_TENANT_COLUMNS',
}


class SqlTenantScope(BaseModel):
    """Tenant identity supplied by the authenticated backend."""

    model_config = ConfigDict(frozen=True)

    org_id: str
    workspace_id: str
    department_ids: list[str] = Field(default_factory=list)
    role_id: str = ''

    @field_validator('org_id', 'workspace_id')
    @classmethod
    def require_id(cls, value: str) -> str:
        if not value.strip() or '\x00' in value:
            raise ValueError('Tenant identifiers must be nonempty strings without NUL characters')
        return value


class SqlRowPolicyRule(BaseModel):
    """One configured external column and its authorized external values."""

    column_name: str
    scope_type: str
    values: list[str]


class SqlTableRowPolicy(BaseModel):
    schema_name: str
    table_name: str
    rules: list[SqlRowPolicyRule]


def validate_tenant_sql(
    sql: str,
    allowed_schema: DatabaseSchema,
    tenant: SqlTenantScope,
    *,
    default_schema: str,
    max_rows: int | None = None,
    scope_schema: DatabaseSchema | None = None,
    policy_mode: str = 'LEGACY_TENANT_COLUMNS',
    row_policies: list[SqlTableRowPolicy] | None = None,
) -> tuple[str, tuple[str, ...]]:
    """Return executable SQL and bound row-policy parameters.

    Legacy callers retain the original tenant-column policy. Production
    requests must supply the source's explicit authorization mode.
    """
    if policy_mode == 'UNCONFIGURED' or policy_mode not in _VALID_POLICY_MODES:
        raise SqlValidationError('The data source has no active authorization policy.')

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
    source_schema = scope_schema if scope_schema is not None else allowed_schema
    source_columns = {
        (table.get('schema', default_schema), table['name']): {
            column['name'] for column in table['columns']
        }
        for table in source_schema['tables']
    }
    scoped_tables = {
        identity for identity, columns in source_columns.items()
        if set(_LEGACY_TENANT_COLUMNS).issubset(columns)
    }
    mapped_policies = {
        (policy.schema_name, policy.table_name): policy
        for policy in (row_policies or [])
    }
    identifiers = {identifier.name.lower() for identifier in select.find_all(exp.Identifier)}
    tables, referenced_columns = _table_reads(select)
    ctes: list[exp.CTE] = []
    params: list[str] = []
    next_suffix = 0

    for key, reads in tables.items():
        table = reads[0]
        identity = (table.db, table.name)
        columns = columns_by_table[identity]
        rules: list[tuple[str, list[str]]] = []

        if policy_mode == 'LEGACY_TENANT_COLUMNS':
            if identity not in scoped_tables:
                raise SqlValidationError(
                    'Generated SQL references a table with no complete legacy tenant scope.'
                )
            rules = [
                ('org_id', [tenant.org_id]),
                ('workspace_id', [tenant.workspace_id]),
            ]
            # Keep the exact two bind values for all legacy table scans.
            if not params:
                params.extend((tenant.org_id, tenant.workspace_id))
            param_start = 1
        elif policy_mode == 'MAPPED_ROW_POLICY':
            policy = mapped_policies.get(identity)
            if not policy or not policy.rules:
                raise SqlValidationError(
                    'Generated SQL references a table with no configured row policy.'
                )
            configured_columns = source_columns.get(identity, set())
            for rule in policy.rules:
                if rule.column_name not in configured_columns or not rule.values:
                    raise SqlValidationError(
                        'Generated SQL references a table with an incomplete row policy.'
                    )
                rules.append((rule.column_name, rule.values))
            param_start = len(params) + 1
        elif policy_mode == 'NATIVE_RESTRICTED_SOURCE':
            connection = source_schema.get('connection', {})
            if connection.get('is_superuser') or connection.get('bypass_rls'):
                raise SqlValidationError(
                    'The database role can bypass native row-level protections.'
                )
            table_metadata = next(
                (item for item in source_schema['tables']
                 if (item.get('schema', default_schema), item['name']) == identity),
                None,
            )
            if not table_metadata or not (
                table_metadata.get('relation_type') == 'view'
                or table_metadata.get('row_security') is True
            ):
                raise SqlValidationError(
                    'Generated SQL references a resource without verified native restrictions.'
                )
            continue
        else:
            # Dedicated sources rely on their explicitly activated
            # source/resource permissions, not EKIP columns in company tables.
            continue

        prefix = '_ekip_tenant_' if policy_mode == 'LEGACY_TENANT_COLUMNS' else '_ekip_policy_'
        name = f'{prefix}{next_suffix}'
        while name in identifiers:
            next_suffix += 1
            name = f'{prefix}{next_suffix}'
        next_suffix += 1
        cte_name = exp.to_identifier(name, quoted=True)
        projection = [column for column in columns if column in referenced_columns[key]]
        cte, rule_params = _restricted_cte(
            table, projection, cte_name, rules, param_start=param_start,
        )
        ctes.append(cte)
        if policy_mode == 'MAPPED_ROW_POLICY':
            params.extend(rule_params)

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
    return scoped_sql, tuple(params)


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


def _restricted_cte(
    table: exp.Table,
    columns: list[str],
    name: exp.Identifier,
    rules: list[tuple[str, list[str]]],
    *,
    param_start: int,
) -> tuple[exp.CTE, list[str]]:
    base_table = table.copy()
    base_table.set('alias', None)
    predicates = []
    params = []
    next_param = param_start
    for column, values in rules:
        if not values:
            raise SqlValidationError('Generated SQL has an empty row-policy scope.')
        placeholders = []
        for value in values:
            placeholders.append(exp.Parameter(this=exp.Literal.number(next_param)))
            params.append(value)
            next_param += 1
        column_ref = exp.column(column, quoted=True)
        if len(placeholders) == 1:
            predicates.append(exp.EQ(this=column_ref, expression=placeholders[0]))
        else:
            predicates.append(exp.In(this=column_ref, expressions=placeholders))

    projection = [exp.column(column, table=table.this.copy(), quoted=True) for column in columns]
    filtered_table = exp.select(*(projection or [exp.Literal.number(1)]))
    filtered_table = filtered_table.from_(base_table).where(exp.and_(*predicates))
    return (
        exp.CTE(this=filtered_table, alias=exp.TableAlias(this=name.copy()), materialized=True),
        params,
    )
