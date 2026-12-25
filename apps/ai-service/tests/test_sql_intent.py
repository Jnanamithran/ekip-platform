import json
from unittest.mock import Mock

import pytest

from generation import sql_intent, sql_query
from generation.schema_prompt import filter_schema_by_grants
from generation.sql_validation import SqlValidationError
from generation.tenant_sql import SqlTenantScope


def test_classify_sql_intent_sends_recent_turns_and_parses_intents(monkeypatch):
    turns = [
        sql_intent.ConversationTurn(
            question="What u got?",
            error="Your question could not be matched to any table.",
        ),
    ]
    for expected in ("schema_question", "meta_or_chat", "data_query"):
        chat = Mock(return_value={"message": {"content": json.dumps({"intent": expected})}})
        monkeypatch.setattr(sql_intent.OLLAMA_CLIENT, "chat", chat)

        result, interpreted = sql_intent.classify_sql_intent("What do you mean by query rejected?", turns)

        assert result == expected
        assert interpreted is None
        payload = json.loads(chat.call_args.kwargs["messages"][1]["content"])
        assert payload["current_message"] == "What do you mean by query rejected?"
        assert payload["recent_turns"] == [{
            "question": "What u got?",
            "error": "Your question could not be matched to any table.",
        }]


def test_classify_sql_intent_returns_safe_spelling_correction(monkeypatch):
    chat = Mock(return_value={"message": {"content": json.dumps({
        "intent": "schema_question",
        "interpreted_question": "What tables do I have access to?",
    })}})
    monkeypatch.setattr(sql_intent.OLLAMA_CLIENT, "chat", chat)
    schema = {"tables": [{
        "schema": "public",
        "name": "orders",
        "columns": [{"name": "order_id", "data_type": "integer"}],
    }]}

    intent, interpreted = sql_intent.classify_sql_intent(
        "What tables do I have accesst o?", authorized_schema=schema,
    )

    assert intent == "schema_question"
    assert interpreted == "What tables do I have access to?"
    payload = json.loads(chat.call_args.kwargs["messages"][1]["content"])
    assert payload["authorized_schema_identifiers"] == [
        "orders", "public.orders", "order_id",
    ]


def test_classify_sql_intent_does_not_rewrite_a_misspelled_schema_identifier(monkeypatch):
    chat = Mock(return_value={"message": {"content": json.dumps({
        "intent": "data_query",
        "interpreted_question": "Show orders from the database",
    })}})
    monkeypatch.setattr(sql_intent.OLLAMA_CLIENT, "chat", chat)
    schema = {"tables": [{"name": "orders", "columns": []}]}

    _, interpreted = sql_intent.classify_sql_intent(
        "Show ordres from the database", authorized_schema=schema,
    )

    assert interpreted is None


def test_format_authorized_schema_response_respects_rbac_grants():
    full_schema = {
        "tables": [
            {
                "schema": "public",
                "name": "orders",
                "relation_type": "table",
                "columns": [
                    {"name": "id", "data_type": "integer"},
                    {"name": "total", "data_type": "numeric"},
                    {"name": "internal_margin", "data_type": "numeric"},
                ],
            },
            {
                "schema": "hr",
                "name": "salaries",
                "relation_type": "table",
                "columns": [{"name": "amount", "data_type": "numeric"}],
            },
        ]
    }
    authorized = filter_schema_by_grants(
        full_schema,
        {("public", "orders"): {"id", "total"}},
        default_schema="public",
    )

    text = sql_intent.format_authorized_schema_response(authorized, "Sales DB")

    assert "**Sales DB**" in text
    assert "**public.orders**" in text
    assert "`id` (integer)" in text
    assert "`total` (numeric)" in text
    assert "internal_margin" not in text
    assert "salaries" not in text


def test_format_authorized_schema_response_handles_no_tables():
    text = sql_intent.format_authorized_schema_response({"tables": []}, "Sales DB")
    assert "do not currently have access to any tables or columns" in text


def test_answer_meta_or_chat_passes_error_context_and_table_names(monkeypatch):
    chat = Mock(return_value={"message": {"content": "That error means no matching table was found."}})
    monkeypatch.setattr(sql_intent.OLLAMA_CLIENT, "chat", chat)
    turns = [
        sql_intent.ConversationTurn(
            question="What u got?",
            error="No matching table or column was found.",
        ),
    ]
    schema = {"tables": [{"schema": "public", "name": "orders", "columns": []}]}

    reply = sql_intent.answer_meta_or_chat("What do you mean by rejected?", schema, turns)

    assert reply == "That error means no matching table was found."
    payload = json.loads(chat.call_args.kwargs["messages"][1]["content"])
    assert payload["authorized_tables"] == ["public.orders"]
    assert payload["recent_turns"][0]["error"] == "No matching table or column was found."


def test_sql_chat_keeps_unrelated_questions_in_scope(monkeypatch):
    chat = Mock()
    monkeypatch.setattr(sql_intent.OLLAMA_CLIENT, "chat", chat)
    schema = {"tables": [{"schema": "public", "name": "orders", "columns": []}]}
    reply = sql_intent.answer_meta_or_chat("What is the capital of Portugal?", schema)
    assert "authorized SQL tables" in reply
    chat.assert_not_called()


def test_sql_generator_escape_hatch_bypasses_execution(monkeypatch):
    chat = Mock(return_value={
        "message": {
            "content": json.dumps({
                "sql": None,
                "cannot_answer_reason": "The authorized tables do not contain employee salary records.",
            }),
        },
    })
    monkeypatch.setattr(sql_query.OLLAMA_CLIENT, "chat", chat)
    execute = Mock()
    source = sql_query.SqlDataSource(
        schema={"tables": [{"name": "orders", "columns": [{"name": "id", "data_type": "integer"}]}]},
        execute=execute,
        authorization_mode="DEDICATED_SOURCE",
    )
    tenant = SqlTenantScope(org_id="org-1", workspace_id="ws-1")

    with pytest.raises(sql_query.CannotAnswerSqlError) as exc_info:
        sql_query.query_with_retry("What is the average CEO salary?", "orders", source, tenant)

    assert "employee salary records" in exc_info.value.reason
    execute.assert_not_called()
    assert chat.call_count == 1


def test_sql_generator_rejects_persistent_tableless_sql(monkeypatch):
    chat = Mock(side_effect=[
        {"message": {"content": json.dumps({"sql": "SELECT 200", "cannot_answer_reason": None})}},
        {"message": {"content": json.dumps({"sql": "SELECT 'This' AS answer", "cannot_answer_reason": None})}},
    ])
    monkeypatch.setattr(sql_query.OLLAMA_CLIENT, "chat", chat)
    execute = Mock()
    source = sql_query.SqlDataSource(
        schema={"tables": [{"name": "orders", "columns": [{"name": "id", "data_type": "integer"}]}]},
        execute=execute,
        authorization_mode="DEDICATED_SOURCE",
    )
    tenant = SqlTenantScope(org_id="org-1", workspace_id="ws-1")

    with pytest.raises(SqlValidationError) as exc_info:
        sql_query.query_with_retry("What is this?", "orders", source, tenant)

    assert exc_info.value.code == "NO_AUTHORIZED_TABLE"
    execute.assert_not_called()
    assert chat.call_count == 2
