import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient, models

import main
from generation import generator
from retrieval import playground, rbac_filter, service
from retrieval.schema import RBACContext, RetrievedChunk
from reranking import reranker


SERVICE_KEY = "playground-test-service-key-123456789"
ROLE = {
    "org_id": "org", "workspace_id": "workspace", "department_id": "operations",
    "department_ids": ["operations"], "role_id": "reader", "allowed_role_ids": ["reader"],
}
CALLER = {**ROLE, "role_id": "admin", "allowed_role_ids": ["admin"]}


def chunk(doc_id, score):
    return RetrievedChunk(
        chunk_id=f"chunk-{doc_id}", document_id=doc_id, filename=f"{doc_id}.txt",
        page_num=1, text=f"Verification note for {doc_id}.", score=score,
    )


@pytest.fixture
def request_body(monkeypatch):
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", SERVICE_KEY)
    return {"query": "What does the verification note say?", "token": "caller-token",
            "rbac": ROLE, "caller_rbac": CALLER}


def test_playground_reports_weighted_stages_and_authorized_prompt(monkeypatch, request_body):
    dense = Mock(return_value=[chunk("dense-doc", 0.8), chunk("revoked", 0.7), chunk("low-doc", 0.5)])
    sparse = Mock(return_value=[chunk("sparse-doc", 2.1), chunk("dense-doc", 1.5)])
    monkeypatch.setattr(playground, "_dense_search", dense)
    monkeypatch.setattr(playground, "sparse_retrieve", sparse)
    versions = {"dense-doc": 1, "low-doc": 2, "sparse-doc": 1}
    authorize = AsyncMock(return_value=versions)
    monkeypatch.setattr(main, "authorize_document_context", authorize)
    predict = Mock(return_value=[0.2, 0.9])
    monkeypatch.setattr(reranker, "_get_reranker", lambda: SimpleNamespace(
        predict=predict, tokenizer=SimpleNamespace(
            encode=lambda text, **_: text.split(), decode=lambda tokens: " ".join(tokens),
            num_special_tokens_to_add=lambda **_: 3,
        ),
    ))
    chat = Mock(return_value={"message": {"content": json.dumps({
        "can_answer": True, "evidence": [{"source": 1, "quote": "Verification note for dense-doc."}],
    })}})
    monkeypatch.setattr(generator, "OLLAMA_CLIENT", SimpleNamespace(chat=chat))
    settings = {"candidate_k": 3, "top_k": 3, "context_k": 2, "dense_weight": 0.01,
                "bm25_weight": 2, "min_dense_score": 0.6, "min_reranker_score": 0.5}
    response = TestClient(main.app).post("/playground", json={**request_body, "settings": settings},
                                         headers={"x-ekip-service-key": SERVICE_KEY})
    assert response.status_code == 200, response.text
    body = response.json()
    assert [row["document_id"] for row in body["stages"]["dense"]] == ["dense-doc", "low-doc"]
    assert [row["document_id"] for row in body["stages"]["bm25"]] == ["sparse-doc", "dense-doc"]
    assert [row["document_id"] for row in body["stages"]["rrf"]] == ["sparse-doc", "dense-doc"]
    assert body["stages"]["rrf"][0]["score"] == round(2 / 61, 6)
    assert [row["score"] for row in body["stages"]["reranker"]] == [0.9, 0.2]
    assert body["context_chunk_ids"] == ["chunk-dense-doc"]
    messages = chat.call_args.kwargs["messages"]
    assert body["prompt"] == {entry["role"]: entry["content"] for entry in messages}
    assert "dense-doc.txt" in body["prompt"]["user"]
    assert "sparse-doc.txt" not in body["prompt"]["user"]
    assert "revoked" not in response.text
    assert body["sources"][0]["document_id"] == "dense-doc"
    assert body["context_document_versions"] == versions
    assert all(ms >= 0 for ms in body["timings_ms"].values())
    assert authorize.await_count == 3
    assert authorize.await_args_list[0].args == ("caller-token", ["dense-doc", "low-doc", "revoked", "sparse-doc"])
    assert authorize.await_args.kwargs["playground"] == {"role_id": "reader", "department_id": "operations"}
    assert dense.call_args.kwargs["within"].role_id == sparse.call_args.kwargs["within"].role_id == "admin"


@pytest.mark.parametrize("fail_after_generation", [False, True])
def test_playground_discards_trace_if_access_changes(monkeypatch, request_body, fail_after_generation):
    monkeypatch.setattr(playground, "_dense_search", lambda *args, **kwargs: [chunk("visible", 1)])
    monkeypatch.setattr(playground, "sparse_retrieve", lambda *args, **kwargs: [])
    monkeypatch.setattr(playground, "rerank", lambda query, rows, top_n: rows)
    authorized = {"visible": 1}
    states = [authorized, authorized, {}] if fail_after_generation else [authorized, {}]
    monkeypatch.setattr(main, "authorize_document_context", AsyncMock(side_effect=states))
    generate = Mock(return_value=generator.GenerationResult("No citation", "fixture", [], ""))
    monkeypatch.setattr(playground, "generate_answer", generate)

    response = TestClient(main.app).post("/playground", json=request_body,
                                         headers={"x-ekip-service-key": SERVICE_KEY})
    assert response.status_code == 409
    assert "visible" not in response.text
    assert generate.call_count == int(fail_after_generation)


def test_playground_requires_service_key_and_valid_settings(monkeypatch, request_body):
    run = AsyncMock()
    monkeypatch.setattr(main, "run_playground", run)
    client = TestClient(main.app)
    assert client.post("/playground", json=request_body).status_code == 401
    headers = {"x-ekip-service-key": SERVICE_KEY}
    invalid = {**request_body, "settings": {"candidate_k": 2, "top_k": 3}}
    assert client.post("/playground", json=invalid, headers=headers).status_code == 422
    foreign = {**request_body, "rbac": {**ROLE, "workspace_id": "other"}}
    assert client.post("/playground", json=foreign, headers=headers).status_code == 403
    run.assert_not_awaited()


@pytest.fixture
def qdrant(monkeypatch):
    client = QdrantClient(":memory:")
    try:
        client.create_collection(service.COLLECTION_NAME, vectors_config={"dense": models.VectorParams(
            size=2, distance=models.Distance.COSINE,
        )})
        monkeypatch.setattr(service, "get_client", lambda: client)
        monkeypatch.setattr(rbac_filter, "get_client", lambda: client)
        monkeypatch.setattr(service, "embed_queries", lambda _: [[1.0, 0.0]])
        yield client
    finally:
        client.close()


def test_dense_and_bm25_apply_both_scopes_to_qdrant(qdrant):
    rows = [
        ("both", "workspace", "operations", ["admin", "reader"]),
        ("reader-only", "workspace", "operations", ["reader"]),
        ("admin-only", "workspace", "operations", ["admin"]),
        ("other-dept", "workspace", "support", ["admin", "reader"]),
        ("other-space", "other", "operations", ["admin", "reader"]),
    ]
    qdrant.upsert(service.COLLECTION_NAME, [
        models.PointStruct(id=str(uuid4()), vector={"dense": [1.0, 0.0]}, payload={
            "document_id": doc_id, "text": "verification note", "org_id": "org",
            "workspace_id": workspace, "department_id": department, "allowed_role_ids": roles,
        }) for doc_id, workspace, department, roles in rows
    ])
    role, caller = RBACContext(**ROLE), RBACContext(**CALLER)
    dense = service._dense_search("verification", role, 10, within=caller)
    assert [row.document_id for row in dense] == ["both"]
    assert [row["document_id"] for row in rbac_filter.fetch_authorized_chunks(role, within=caller)] == ["both"]
