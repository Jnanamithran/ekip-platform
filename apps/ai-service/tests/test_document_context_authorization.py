import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import main
from retrieval.schema import RBACContext, RetrievedChunk


def chunk(document_id):
    return RetrievedChunk(
        chunk_id=f"chunk-{document_id}",
        document_id=document_id,
        filename=f"{document_id}.txt",
        page_num=1,
        text=f"Content from {document_id}",
        score=1.0,
    )


def setup_pipeline(monkeypatch, chunks, authorization_responses):
    generated_context = []
    monkeypatch.setattr(main, "hybrid_retrieve", lambda **_: chunks)
    monkeypatch.setattr(
        main,
        "authorize_document_context",
        AsyncMock(side_effect=authorization_responses),
    )

    def rerank(query, chunks, top_n):
        return chunks

    def generate_answer(query, chunks):
        generated_context.extend(chunks)
        return SimpleNamespace(answer="generated")

    monkeypatch.setattr(main, "rerank", rerank)
    monkeypatch.setattr(main, "generate_answer", generate_answer)
    monkeypatch.setattr(
        main,
        "extract_citations",
        lambda *_: SimpleNamespace(
            answer="answer",
            citations=[],
            model="test",
            has_answer=False,
        ),
    )
    monkeypatch.setattr(main, "report_progress", lambda *args, **kwargs: asyncio.sleep(0))
    rbac = RBACContext(
        org_id="org-1",
        workspace_id="workspace-1",
        department_id="department-1",
        department_ids=["department-1"],
        role_id="role-1",
        allowed_role_ids=["role-1"],
    )
    return generated_context, rbac


def test_text_context_is_authorized_before_reranking_and_generation(monkeypatch):
    generated_context, rbac = setup_pipeline(
        monkeypatch,
        [chunk("allowed"), chunk("revoked")],
        [{"allowed": 1}, {"allowed": 1}],
    )

    result = asyncio.run(main.run_text_pipeline("question", rbac, "token", "request"))

    assert [item.document_id for item in generated_context] == ["allowed"]
    assert result["context_document_versions"] == {"allowed": 1}


def test_changed_document_policy_is_excluded_before_generation(monkeypatch):
    generated_context, rbac = setup_pipeline(
        monkeypatch,
        [chunk("changed")],
        [{"changed": 1}, {"changed": 2}],
    )

    result = asyncio.run(main.run_text_pipeline("question", rbac, "token", "request"))

    assert generated_context == []
    assert result["context_document_versions"] == {}
