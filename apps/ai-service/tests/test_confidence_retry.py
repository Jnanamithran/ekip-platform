import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import main
from retrieval.confidence import assess_retrieval_confidence


def chunk(score=0.8):
    return SimpleNamespace(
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


def test_low_confidence_retries_once_then_uses_supported_answer(monkeypatch):
    queries = []
    generations = []
    candidate = chunk()
    monkeypatch.setenv("RAG_MIN_RERANKER_SCORE", "0.5")
    monkeypatch.setenv("RAG_MIN_RERANKER_MARGIN", "0.1")

    async def authorize(_token, document_ids):
        return {document_id: 1 for document_id in document_ids}

    async def no_progress(*_args, **_kwargs):
        return None

    monkeypatch.setattr(main, "authorize_document_context", authorize)
    monkeypatch.setattr(main, "report_progress", no_progress)
    monkeypatch.setattr(main, "has_visual_docs", lambda _rbac: False)
    monkeypatch.setattr(
        main,
        "hybrid_retrieve",
        lambda query, rbac, top_k: (queries.append(query) or [candidate]),
    )
    monkeypatch.setattr(
        main,
        "rerank",
        lambda query, chunks, top_n: [chunk(-0.2)] if query == "original question" else [candidate],
    )
    monkeypatch.setattr(main, "rewrite_query", lambda query: "annual leave allowance")
    monkeypatch.setattr(
        main,
        "generate_answer",
        lambda query, chunks: (
            generations.append(query)
            or SimpleNamespace(
                answer="Annual leave is 20 days per year. [SOURCE 1]",
                context_chunks=chunks,
                model="test",
                conflict=False,
            )
        ),
    )
    rbac = main.RBACContext(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        role_id="reader", allowed_role_ids=["reader"],
    )

    result = asyncio.run(main.run_text_pipeline("original question", rbac, "token", "request"))

    assert queries == ["original question", "annual leave allowance"]
    assert generations == ["annual leave allowance"]
    assert result["has_answer"] is True
    assert result["sources"][0]["id"] == "chunk-1"


def test_unanswerable_support_check_retries_at_most_once_then_abstains(monkeypatch):
    queries = []
    generations = []
    candidate = chunk()
    monkeypatch.setenv("RAG_MIN_RERANKER_SCORE", "0.5")
    monkeypatch.setenv("RAG_MIN_RERANKER_MARGIN", "0.1")

    async def authorize(_token, document_ids):
        return {document_id: 1 for document_id in document_ids}

    async def no_progress(*_args, **_kwargs):
        return None

    monkeypatch.setattr(main, "authorize_document_context", authorize)
    monkeypatch.setattr(main, "report_progress", no_progress)
    monkeypatch.setattr(main, "has_visual_docs", lambda _rbac: False)
    monkeypatch.setattr(
        main,
        "hybrid_retrieve",
        lambda query, rbac, top_k: (queries.append(query) or [candidate]),
    )
    monkeypatch.setattr(main, "rerank", lambda query, chunks, top_n: [candidate])
    monkeypatch.setattr(main, "rewrite_query", lambda query: "rewritten question")

    def unsupported(query, chunks):
        generations.append(query)
        return SimpleNamespace(
            answer="I don't know.", context_chunks=chunks, model="test", conflict=False,
        )

    monkeypatch.setattr(main, "generate_answer", unsupported)
    rbac = main.RBACContext(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        role_id="reader", allowed_role_ids=["reader"],
    )

    result = asyncio.run(main.run_text_pipeline("original question", rbac, "token", "request"))

    assert queries == ["original question", "rewritten question"]
    assert generations == ["original question", "rewritten question"]
    assert result["has_answer"] is False
    assert result["sources"] == []
    assert result["answer"] == main.NO_DOCUMENT_ANSWER


def test_low_confidence_after_one_retry_returns_unable_to_answer(monkeypatch):
    queries = []
    async def authorize(_token, document_ids):
        return {document_id: 1 for document_id in document_ids}

    async def no_progress(*_args, **_kwargs):
        return None

    monkeypatch.setenv("RAG_MIN_RERANKER_SCORE", "0.5")
    monkeypatch.setenv("RAG_MIN_RERANKER_MARGIN", "0.1")
    monkeypatch.setattr(main, "authorize_document_context", authorize)
    monkeypatch.setattr(main, "report_progress", no_progress)
    monkeypatch.setattr(
        main, "hybrid_retrieve",
        lambda query, rbac, top_k: (queries.append(query) or [chunk(-0.2)]),
    )
    monkeypatch.setattr(main, "rerank", lambda query, chunks, top_n: chunks)
    monkeypatch.setattr(main, "rewrite_query", lambda _query: "rewritten question")
    generate = Mock()
    monkeypatch.setattr(main, "generate_answer", generate)
    rbac = main.RBACContext(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        role_id="reader", allowed_role_ids=["reader"],
    )

    result = asyncio.run(main.run_text_pipeline("original question", rbac, "token", "request"))

    assert queries == ["original question", "rewritten question"]
    generate.assert_not_called()
    assert result["has_answer"] is False
    assert result["answer"] == main.NO_DOCUMENT_ANSWER
