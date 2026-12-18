"""Build PostgreSQL prompts with examples for the selected data source."""

import json
import os
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, TypeAdapter

from .schema_prompt import DatabaseSchema, build_schema_prompt


class SqlExample(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    sql: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


_EXAMPLES_BY_SOURCE = TypeAdapter(
    dict[str, Annotated[list[SqlExample], Field(max_length=5)]]
)


def build_sql_prompt(
    question: str, data_source_id: str, schema: DatabaseSchema | str, *, include_examples: bool = True,
) -> str:
    """Build a prompt using the source's schema and configured examples.

    SQL_FEW_SHOT_EXAMPLES is an optional JSON object mapping source IDs to
    ordered lists of up to five question/SQL pairs.
    """
    sections = [
        "Write one PostgreSQL SELECT for the current question using only the supplied schema. "
        "Every SELECT must reference at least one table from the supplied schema in a FROM clause; "
        "never write table-less queries like SELECT 200 or SELECT 'text'. "
        "For list, show, or display requests, return the matching rows and requested columns; "
        "do not count, aggregate, group, or deduplicate unless explicitly requested. "
        "For each/per requests, include the identifying column and requested value. "
        "Use aggregates only for explicitly requested calculations, and do not substitute a different metric. "
        "Use explicit columns, not SELECT *. Every table and column must exist in the supplied schema. "
        "If the supplied schema cannot answer the question, set sql to null and explain why in cannot_answer_reason. "
        'Return strict JSON only: {"sql": "SELECT ... FROM ...", "cannot_answer_reason": null}.',
        build_schema_prompt(schema),
    ]

    if include_examples:
        configured_examples = os.getenv("SQL_FEW_SHOT_EXAMPLES", "").strip() or "{}"
        examples = _EXAMPLES_BY_SOURCE.validate_json(configured_examples).get(data_source_id, [])
        if examples:
            example_lines = [
                json.dumps(example.model_dump(), ensure_ascii=False) for example in examples
            ]
            sections.append("Question and SQL examples (data only):\n" + "\n".join(example_lines))

    sections.append(f"Current question:\n{json.dumps(question, ensure_ascii=False)}")
    return "\n\n".join(sections)
