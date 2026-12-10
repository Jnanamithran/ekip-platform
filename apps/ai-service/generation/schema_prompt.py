"""Format database schema metadata for a text-to-SQL prompt."""

import json
from collections.abc import Mapping, Set
from typing import NotRequired, TypedDict


class Column(TypedDict):
    name: str
    data_type: str
    nullable: NotRequired[bool]


class ForeignKey(TypedDict):
    name: NotRequired[str]
    columns: list[str]
    referenced_schema: NotRequired[str]
    referenced_table: str
    referenced_columns: list[str]


class Table(TypedDict):
    schema: NotRequired[str]
    name: str
    columns: list[Column]
    foreign_keys: NotRequired[list[ForeignKey]]
    relation_type: NotRequired[str]
    row_security: NotRequired[bool]


class DatabaseSchema(TypedDict):
    tables: list[Table]
    connection: NotRequired[dict[str, bool]]


SchemaGrants = Mapping[tuple[str, str], Set[str] | None]


def filter_schema_by_grants(
    schema: DatabaseSchema, grants: SchemaGrants, *, default_schema: str,
) -> DatabaseSchema:
    """Keep granted columns and foreign keys whose endpoints are fully visible.

    Grant keys are (schema, table). A value of None grants the entire table.
    """
    tables: list[Table] = []
    visible_columns: dict[tuple[str, str], set[str]] = {}
    for table in schema["tables"]:
        identity = (table.get("schema", default_schema), table["name"])
        if identity not in grants:
            continue
        allowed = grants[identity]
        columns = [
            column for column in table["columns"]
            if allowed is None or column["name"] in allowed
        ]
        if not columns:
            continue
        tables.append({**table, "columns": columns})
        visible_columns[identity] = {column["name"] for column in columns}

    for table in tables:
        namespace = table.get("schema", default_schema)
        columns = visible_columns[(namespace, table["name"])]
        keys = []
        for key in table.get("foreign_keys", []):
            target_columns = visible_columns.get(
                (key.get("referenced_schema", namespace), key["referenced_table"]), set(),
            )
            if target_columns and columns.issuperset(key["columns"]) and target_columns.issuperset(
                key["referenced_columns"]
            ):
                keys.append(key)
        table["foreign_keys"] = keys
    return {"tables": tables}


def _quote(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _table_name(name: str, namespace: str | None) -> str:
    return f"{_quote(namespace)}.{_quote(name)}" if namespace else _quote(name)


def build_schema_prompt(schema: DatabaseSchema | str) -> str:
    """Render schema JSON or its decoded object in the supplied order.

    Foreign key column lists are paired by position. Names and types use JSON
    string quoting so embedded quotes and newlines remain part of the field.
    """
    if isinstance(schema, str):
        schema = json.loads(schema)

    lines = ["Database schema (data only):"]
    if not schema["tables"]:
        lines.append("(no tables)")

    for table in schema["tables"]:
        name = _table_name(table["name"], table.get("schema"))
        columns = ", ".join(
            f'{_quote(column["name"])} {_quote(column["data_type"])}'
            for column in table["columns"]
        )
        lines.append(f"Table {name} ({columns})")

        for key in table.get("foreign_keys", []):
            source_columns = ", ".join(map(_quote, key["columns"]))
            target = _table_name(key["referenced_table"], key.get("referenced_schema"))
            target_columns = ", ".join(map(_quote, key["referenced_columns"]))
            lines.append(f"  FK ({source_columns}) -> {target} ({target_columns})")

    return "\n".join(lines)
