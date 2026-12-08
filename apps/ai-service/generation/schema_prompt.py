"""Format database schema metadata for a text-to-SQL prompt."""

import json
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


class DatabaseSchema(TypedDict):
    tables: list[Table]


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
