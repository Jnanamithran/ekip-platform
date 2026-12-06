import json

import pytest
from pydantic import ValidationError

from generation.sql_prompt import build_sql_prompt


def test_sql_prompt_uses_only_the_selected_sources_examples(monkeypatch):
    orders_examples = [
        {"question": "How many orders are there?", "sql": "SELECT COUNT(*)\nFROM sales.orders;"},
        {"question": "Which orders shipped?", "sql": "SELECT id FROM sales.orders WHERE shipped;"},
    ]
    examples = {
        "orders": orders_examples,
        "customers": [
            {"question": "List customers", "sql": "SELECT name FROM crm.customers;"},
        ],
    }
    monkeypatch.setenv("SQL_FEW_SHOT_EXAMPLES", json.dumps(examples))
    schema = json.dumps({"tables": [{"schema": "sales", "name": "orders", "columns": []}]})

    prompt = build_sql_prompt("What shipped today?", "orders", schema)

    _, schema_section, example_section, question_section = prompt.split("\n\n")
    assert schema_section == 'Database schema (data only):\nTable "sales"."orders" ()'
    heading, *pairs = example_section.splitlines()
    assert heading == "Question and SQL examples (data only):"
    assert [json.loads(pair) for pair in pairs] == orders_examples
    assert question_section == 'Current question:\n"What shipped today?"'


@pytest.mark.parametrize(
    "config",
    [None, "", "{}", '{"orders": []}', '{"other": [{"question": "List entries", "sql": "SELECT 1"}]}'],
)
def test_sql_prompt_omits_examples_without_a_matching_configuration(monkeypatch, config):
    if config is None:
        monkeypatch.delenv("SQL_FEW_SHOT_EXAMPLES", raising=False)
    else:
        monkeypatch.setenv("SQL_FEW_SHOT_EXAMPLES", config)

    prompt = build_sql_prompt("What shipped today?", "orders", {"tables": []})

    assert prompt.split("\n\n")[1:] == [
        "Database schema (data only):\n(no tables)",
        'Current question:\n"What shipped today?"',
    ]


@pytest.mark.parametrize(
    "examples",
    [
        [{"question": "Count orders"}],
        [{"question": "Count orders", "sql": " "}],
        [{"question": "Count orders", "sql": "SELECT COUNT(*) FROM orders"}] * 6,
    ],
)
def test_sql_prompt_rejects_invalid_example_configuration(monkeypatch, examples):
    monkeypatch.setenv("SQL_FEW_SHOT_EXAMPLES", json.dumps({"orders": examples}))

    with pytest.raises(ValidationError, match=r"orders"):
        build_sql_prompt("What shipped today?", "orders", {"tables": []})
