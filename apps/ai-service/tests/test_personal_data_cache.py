from unittest.mock import AsyncMock

import pytest

import main


@pytest.mark.asyncio
async def test_masked_answers_bypass_the_unmasked_cache(monkeypatch, stub_ask_index):
    stub_ask_index("document")
    models = AsyncMock(return_value={"qwen3.5:4b": "digest"})
    original = "An unmasked answer returned only to the backend."
    monkeypatch.setattr(main, "installed_ollama_models", models)
    monkeypatch.setattr(main, "run_text_pipeline", AsyncMock(return_value={
        "answer": original, "sources": [], "model": "qwen3.5:4b", "has_answer": True,
        "context_document_versions": {"document": 1},
    }))
    req = main.AskRequest(
        query="A question", token="user-token", request_id="test", redact_personal_data=True,
        rbac=main.RBACInfo(org_id="org", workspace_id="workspace", department_id="dept",
                           role_id="role", user_id="viewer"),
    )
    metrics = {"retrieved_count": 0, "top_rerank_score": None}
    result = await main.answer_request(req, lambda *_: None, metrics)
    assert result.answer == original
    assert not main._answers
    models.assert_not_awaited()
