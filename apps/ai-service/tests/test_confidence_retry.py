import asyncio
from types import SimpleNamespace
from retrieval.schema import IndexScope, RetrievedChunk
from unittest.mock import AsyncMock
from unittest.mock import Mock

import main
from retrieval.confidence import assess_retrieval_confidence


def chunk(score=0.8):
    return RetrievedChunk(
        chunk_id="chunk-1",
        document_id="doc-1",
        filename="policy.txt",
        page_num=1,
        text="Annual leave is 20 days per year.",
        score=score,
        source="reranked",
    )


def test_confidence_uses_score_and_margin_thresholds(monkeypatch):
    monkeypatch.setenv("RAG_MIN_RERANKER_SCORE", "0.4")
    monkeypatch.setenv("RAG_MIN_RERANKER_MARGIN", "0.25")

    assert assess_retrieval_confidence([chunk(0.8), chunk(0.3)]).confident
    assert not assess_retrieval_confidence([chunk(0.8), chunk(0.7)]).confident
    assert not assess_retrieval_confidence([chunk(0.2)]).confident


def test_empty_or_unscored_results_are_safe():
    assert not assess_retrieval_confidence([]).confident
    assert assess_retrieval_confidence([SimpleNamespace(document_id="legacy")]).confident


def run_pipeline(monkeypatch, scores, answer):
    queries = []
    rbac = main.RBACContext(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        role_id="reader", allowed_role_ids=["reader"],
        index_scope=IndexScope(exclude=[], revisions={"doc-1": 1}),
    )

    async def search(text, *_args):
        queries.append(text)
        return [chunk(scores[len(queries) - 1])]

    generate = Mock(side_effect=lambda query, chunks, **_: SimpleNamespace(
        answer=answer, context_chunks=chunks, model="test",
    ))
    monkeypatch.setattr(main, "search", search)
    monkeypatch.setattr(main, "authorize_document_context", AsyncMock(return_value={"doc-1": 1}))
    monkeypatch.setattr(main, "query_vectors", AsyncMock(return_value=None))
    monkeypatch.setattr(main, "rerank", lambda query, chunks, top_n: chunks)
    monkeypatch.setattr(main, "pack_context", lambda _rbac, chunks, _query: chunks)
    monkeypatch.setattr(main, "rewrite_query_details", lambda _query, **_kwargs: ("annual leave allowance", None))
    monkeypatch.setattr(main, "generate_answer", generate)

    result = asyncio.run(main.run_text_pipeline(
        "original question", rbac, "token", plan=main.Plan(["doc-1"], [None], "fixture", False),
        vectors=None, emit=lambda *_: None, metrics={"retrieved_count": 0},
    ))
    return result, queries, generate


def test_low_confidence_retries_once_then_uses_original_question_for_generation(monkeypatch):
    result, queries, generate = run_pipeline(monkeypatch, [-3, 2], "Annual leave is 20 days. [S1]")
    assert queries == ["original question", "annual leave allowance"]
    generate.assert_called_once()
    assert generate.call_args.kwargs["query"] == "original question"
    assert result["has_answer"] is True
    assert result["sources"][0]["id"] == "chunk-1"


def test_model_abstention_does_not_repeat_strong_retrieval(monkeypatch):
    result, queries, generate = run_pipeline(monkeypatch, [2], "NOT_FOUND")
    assert queries == ["original question"]
    generate.assert_called_once()
    assert result["has_answer"] is False
    assert result["sources"] == []


def test_ask_pipeline_includes_the_citation_warning(monkeypatch):
    result, _, _ = run_pipeline(monkeypatch, [2], "Annual leave is 200 days. [S1]")

    assert result["has_answer"]
    assert main.AskResponse(**result).unsupported_sentences == ["Annual leave is 200 days."]


def test_low_confidence_after_one_retry_returns_unable_to_answer(monkeypatch):
    result, queries, generate = run_pipeline(monkeypatch, [-8, -7], "unused")
    assert queries == ["original question", "annual leave allowance"]
    generate.assert_not_called()
    assert result["has_answer"] is False
    assert result["answer"] == main.NO_DOCUMENT_ANSWER


def test_empty_retrieval_retries_with_typo_correction_and_returns_interpretation(monkeypatch):
    rbac = main.RBACContext(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        role_id="reader", allowed_role_ids=["reader"],
        index_scope=IndexScope(exclude=[], revisions={"doc-1": 1}),
    )
    queries = []
    searches = [[], [chunk(2)]]

    async def search(text, *_args):
        queries.append(text)
        return searches[len(queries) - 1]

    generate = Mock(side_effect=lambda query, chunks, **_: SimpleNamespace(
        answer="Annual leave is 20 days. [S1]", context_chunks=chunks, model="test",
    ))
    monkeypatch.setattr(main, "search", search)
    monkeypatch.setattr(main, "authorize_document_context", AsyncMock(return_value={"doc-1": 1}))
    monkeypatch.setattr(main, "query_vectors", AsyncMock(return_value=None))
    monkeypatch.setattr(main, "rerank", lambda query, chunks, top_n: chunks)
    monkeypatch.setattr(main, "pack_context", lambda _rbac, chunks, _query: chunks)
    monkeypatch.setattr(main, "rewrite_query_details", lambda *_args, **_kwargs: (
        "annual leave allowance",
        "How many days of annual leave can I take?",
    ))
    monkeypatch.setattr(main, "generate_answer", generate)

    result = asyncio.run(main.run_text_pipeline(
        "How many days of annual leave can I tak?", rbac, "token",
        plan=main.Plan(["doc-1"], [None], "fixture", False),
        vectors=None, emit=lambda *_: None, metrics={"retrieved_count": 0},
    ))

    assert queries == ["How many days of annual leave can I tak?", "annual leave allowance"]
    assert result["interpreted_question"] == "How many days of annual leave can I take?"
    assert generate.call_args.kwargs["query"] == result["interpreted_question"]
