import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient, models

import main
from generation import generator
from retrieval import rbac_filter, service
from embeddings import versions
from retrieval.schema import IndexScope, RBACContext, RetrievedChunk


def chunk(document_id):
    return RetrievedChunk(
        chunk_id=f"chunk-{document_id}",
        document_id=document_id,
        filename=f"{document_id}.txt",
        page_num=1,
        text=f"Content from {document_id}",
        score=1.0,
    )


def test_dense_and_bm25_use_live_grants_while_vector_metadata_is_stale(monkeypatch):
    qdrant = QdrantClient(":memory:")
    reader_scope = {
        "org_id": "org", "workspace_id": "workspace", "department_id": "ops",
        "role_id": "reader", "allowed_role_ids": ["reader"],
    }
    revisions = {"retained": 2, "staff-guide": 1, "meeting-room": 1}
    scope = IndexScope(exclude=[], revisions=revisions, grants={
        "retained": {"department_id": "ops", "role_ids": ["reader"]},
        "staff-guide": {"department_id": "ops", "role_ids": ["other"]},
        "meeting-room": {"department_id": "ops", "role_ids": ["other"]},
    })
    reader = RBACContext(**reader_scope, index_scope=scope)
    manager = RBACContext(**{**reader_scope, "is_owner": True})
    try:
        monkeypatch.setattr(service, "get_client", lambda: qdrant)
        monkeypatch.setattr(versions, "get_write_client", lambda: qdrant)
        monkeypatch.setattr(rbac_filter, "get_client", lambda: qdrant)
        monkeypatch.setattr(service, "embed_queries", lambda _: [[1.0]])
        qdrant.create_collection(
            service.COLLECTION_NAME,
            vectors_config={"dense": models.VectorParams(
                size=1, distance=models.Distance.COSINE,
            )},
            sparse_vectors_config={"sparse": models.SparseVectorParams()},
        )
        qdrant.upsert(service.COLLECTION_NAME, [
            models.PointStruct(
                id=str(uuid4()),
                vector={
                    "dense": [1.0],
                    "sparse": service.sparse_vectors([text])[0],
                },
                payload={
                    **reader_scope, "document_id": name, "filename": f"{name}.txt",
                    "page_num": 1, "text": text, "allowed_role_ids": indexed_roles, "org_id": org,
                },
            ) for name, text, indexed_roles, org in [
                ("revoked", "Archived travel reimbursement is private.", ["reader"], "org"),
                ("deleted", "Deleted travel reimbursement details.", ["reader"], "org"),
                ("retained", "Travel reimbursement requires receipts.", ["old-role"], "org"),
                ("staff-guide", "Uniforms are available from reception.", ["reader"], "org"),
                ("meeting-room", "Meeting rooms have projectors.", ["reader"], "org"),
                ("retained", "Travel reimbursement from a different tenant.", ["reader"], "foreign-org"),
            ]
        ])
        query = "travel reimbursement"
        dense = service._dense_search(query, reader, 5)
        sparse = service.sparse_retrieve(query, reader, 5)
        assert {chunk.document_id for chunk in dense} == set(revisions)
        assert [chunk.document_id for chunk in sparse] == ["retained"]
        assert {chunk.text for chunk in dense if chunk.document_id == "retained"} == {
            "Travel reimbursement requires receipts.",
        }
        assert [chunk.document_id for chunk in service._dense_search(query, reader, 5, within=manager)] == ["retained"]

        reader.index_scope = IndexScope(exclude=[], revisions={})
        assert service._dense_search(query, reader, 5) == []
        assert service.sparse_retrieve(query, reader, 5) == []
    finally:
        qdrant.close()


def test_delayed_acl_write_cannot_restore_an_old_role():
    qdrant = QdrantClient(":memory:")
    try:
        collection = service.COLLECTION_NAME
        qdrant.create_collection(collection, vectors_config={"dense": models.VectorParams(size=1, distance=models.Distance.COSINE)})
        point = models.PointStruct(id=str(uuid4()), vector={"dense": [1.0]}, payload={
            "document_id": "doc", "org_id": "org", "workspace_id": "workspace",
            "allowed_role_ids": ["revoked-role", "retained-role"],
        })
        qdrant.upsert(collection, [point])
        for revision, roles in [(3, ["retained-role"]), (2, ["revoked-role", "retained-role"])]:
            qdrant.set_payload(collection, {"acl_revision": revision, "allowed_role_ids": roles}, points=models.Filter(
                must=[models.FieldCondition(key=key, match=models.MatchValue(value=value))
                      for key, value in [("document_id", "doc"), ("org_id", "org"), ("workspace_id", "workspace")]],
                should=[
                    models.IsEmptyCondition(is_empty=models.PayloadField(key="acl_revision")),
                    models.FieldCondition(key="acl_revision", range=models.Range(lte=revision)),
                ],
            ))
        [stored] = qdrant.retrieve(collection, ids=[point.id])
        assert stored.payload["acl_revision"] == 3
        assert stored.payload["allowed_role_ids"] == ["retained-role"]
    finally:
        qdrant.close()


def setup_pipeline(monkeypatch, chunks, authorization_responses):
    generated_context = []
    monkeypatch.setattr(main, "search", AsyncMock(return_value=chunks))
    monkeypatch.setattr(main, "pack_context", lambda _rbac, chunks, _query: chunks)
    monkeypatch.setattr(
        main,
        "authorize_document_context",
        AsyncMock(side_effect=authorization_responses),
    )

    def rerank(query, chunks, top_n):
        return chunks

    def generate_answer(query, chunks, **kwargs):
        generated_context.extend(chunks)
        return SimpleNamespace(answer="generated")

    monkeypatch.setattr(main, "rerank", rerank)
    monkeypatch.setattr(main, "generate_answer", generate_answer)
    monkeypatch.setattr(main, "rewrite_query_details", lambda query, **_kwargs: (query, None))
    monkeypatch.setattr(
        main,
        "extract_citations",
        lambda *_: SimpleNamespace(
            answer="answer",
            citations=[],
            model="test",
            has_answer=False, conflict=False, unsupported_sentences=[],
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
    rbac.index_scope = IndexScope(exclude=[], revisions={c.document_id: 1 for c in chunks})
    return generated_context, rbac


def test_text_context_is_authorized_before_reranking_and_generation(monkeypatch):
    generated_context, rbac = setup_pipeline(
        monkeypatch,
        [chunk("allowed"), chunk("revoked")],
        [{"allowed": 1}, {"allowed": 1}],
    )

    result = asyncio.run(main.run_text_pipeline("question", rbac, "token", plan=main.Plan(list(rbac.index_scope.revisions), [None], "fixture", False), vectors=None, emit=lambda *_: None, metrics={"retrieved_count": 0}))

    assert [item.document_id for item in generated_context] == ["allowed"]
    assert result["context_document_versions"] == {"allowed": 1}


def test_changed_document_policy_is_excluded_before_generation(monkeypatch):
    generated_context, rbac = setup_pipeline(
        monkeypatch,
        [chunk("changed")],
        [{"changed": 1}, {"changed": 2}],
    )

    result = asyncio.run(main.run_text_pipeline("question", rbac, "token", plan=main.Plan(list(rbac.index_scope.revisions), [None], "fixture", False), vectors=None, emit=lambda *_: None, metrics={"retrieved_count": 0}))

    assert generated_context == []
    assert result["context_document_versions"] == {}


def test_replaced_document_revision_is_excluded_before_reranking(monkeypatch):
    generated, rbac = setup_pipeline(monkeypatch, [chunk("replaced")], [{"replaced": 2}, {}])
    rbac.index_scope = IndexScope(exclude=[], revisions={"replaced": 1})
    ranked = Mock(return_value=[])
    monkeypatch.setattr(main, "rerank", ranked)
    asyncio.run(main.run_text_pipeline("question", rbac, "token", plan=main.Plan(list(rbac.index_scope.revisions), [None], "fixture", False), vectors=None, emit=lambda *_: None, metrics={"retrieved_count": 0}))
    assert generated == []
    assert ranked.call_args.kwargs["chunks"] == []


@pytest.mark.parametrize("version", [None, "next"])
def test_versioned_search_only_ranks_the_active_copy(monkeypatch, version):
    key = "replacement-test-service-key-long-enough"
    scope = {
        "org_id": "org", "workspace_id": "workspace", "department_id": "dept",
        "role_id": "reader", "allowed_role_ids": ["reader"],
    }
    revision = 2 if version else 1
    allowed = [{"key": "index_version", "match": {"any": [version or "doc"]}}]
    if version is None:
        allowed.append({"is_empty": {"key": "index_version"}})

    def backend(request):
        if request.url.path == "/ai/index-scope":
            assert request.headers["x-ekip-service-key"] == key
            assert request.headers["authorization"] == "Bearer user-token"
            return httpx.Response(200, json={
                "exclude": [{
                    "must": [{"key": "document_id", "match": {"any": ["doc"]}}],
                    "must_not": allowed,
                }],
                "revisions": {"doc": revision},
            })
        assert request.url.path == "/ai/authorize-context"
        return httpx.Response(200, json={"documents": {"doc": revision}})

    client_factory = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: client_factory(
        transport=httpx.MockTransport(backend), **kw,
    ))
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", key)
    monkeypatch.setattr(main, "has_visual_docs", lambda *_: False)
    monkeypatch.setattr(main, "report_progress", lambda *args, **kwargs: asyncio.sleep(0))
    ranked = Mock(return_value=[])
    monkeypatch.setattr(main, "rerank", ranked)
    monkeypatch.setattr(main, "generate_answer", Mock(return_value=SimpleNamespace(answer="answer")))
    monkeypatch.setattr(main, "extract_citations", lambda *_: SimpleNamespace(
        answer="answer", citations=[], model="fixture", has_answer=False,
    ))

    db = QdrantClient(":memory:")
    try:
        monkeypatch.setattr(service, "get_client", lambda: db)
        monkeypatch.setattr(versions, "get_write_client", lambda: db)
        monkeypatch.setattr(rbac_filter, "get_client", lambda: db)
        monkeypatch.setattr(main, "query_vectors", AsyncMock(return_value=([1.0], models.SparseVector(indices=[], values=[]))))
        db.create_collection(service.COLLECTION_NAME, vectors_config={"dense": models.VectorParams(
            size=1, distance=models.Distance.COSINE,
        )})
        db.upsert(service.COLLECTION_NAME, [
            models.PointStruct(id=str(uuid4()), vector={"dense": [1.0]}, payload={
                **scope, "document_id": "doc", "filename": "policy.txt", "page_num": 1, "text": text,
                "is_latest": True, "chunk_index": 0, "doc_family_id": "policy",
                **({"index_version": index_version} if index_version else {}),
                **({"index_pending": True} if index_pending else {}),
            }) for index_version, text, index_pending in [
                (None, "original content", False),
                ("next", "replacement content", False),
                ("failed", "failed attempt content", False),
                ("pending", "pending attempt content", True),
            ]
        ])
        response = TestClient(main.app).post("/ask", headers={"x-ekip-service-key": key}, json={
            "query": "What is active?", "rbac": scope, "token": "user-token", "request_id": "replacement",
            "versioned_search": True,
        })
        assert response.status_code == 200, response.text
        assert [c.text for c in ranked.call_args.kwargs["chunks"]] == [
            "replacement content" if version else "original content",
        ]
    finally:
        db.close()


@pytest.mark.parametrize("failure", [None, "before-rerank", "before-generation", "unexpected-document"])
def test_ask_rechecks_stale_index_at_authorization_http_boundary(monkeypatch, failure):
    monkeypatch.setattr(main, "_answers", {})
    key = "text-recheck-service-key-long-enough"
    rbac = {
        "org_id": "org", "workspace_id": "workspace", "department_id": "ops",
        "role_id": "reader", "allowed_role_ids": ["reader"],
    }
    calls = []
    def authorize(request):
        if request.url.path == "/ai/index-scope":
            return httpx.Response(200, json={"exclude": [], "revisions": {
                "stable": 1, "stale": 2, "revoked": 1, "changed": 1,
            }})
        assert request.url.path == "/ai/authorize-context"
        assert request.headers["Authorization"] == "Bearer reader-token"
        calls.append(json.loads(request.content)["document_ids"])
        if len(calls) == 1:
            assert calls[-1] == ["changed", "revoked", "stable", "stale"]
            if failure == "before-rerank":
                raise httpx.ConnectError("private-backend-address", request=request)
            if failure == "unexpected-document":
                return httpx.Response(200, json={"documents": {"unrequested": 1, "stable": 1}})
            return httpx.Response(200, json={"documents": {"stable": 1, "revoked": 1, "changed": 1}})
        assert calls[-1] == ["changed", "revoked", "stable"]
        if failure == "before-generation":
            return httpx.Response(503, text="private-backend-address")
        return httpx.Response(200, json={"documents": {"stable": 1, "changed": 2}})

    original_client = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **kw: original_client(
        transport=httpx.MockTransport(authorize), **kw,
    ))
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", key)
    monkeypatch.setattr(main, "has_visual_docs", lambda *_: False)
    rerank = Mock(side_effect=lambda query, chunks, top_n: chunks)
    monkeypatch.setattr(main, "rerank", rerank)
    chat = Mock(return_value={"message": {"content": "Policy evidence for stable. [S1]"}})
    monkeypatch.setattr(generator.OLLAMA_CLIENT, "chat", chat)

    qdrant = QdrantClient(":memory:")
    try:
        monkeypatch.setattr(service, "get_client", lambda: qdrant)
        monkeypatch.setattr(versions, "get_write_client", lambda: qdrant)
        monkeypatch.setattr(rbac_filter, "get_client", lambda: qdrant)
        monkeypatch.setattr(main, "query_vectors", AsyncMock(return_value=([1.0, 0.0], models.SparseVector(indices=[], values=[]))))
        qdrant.create_collection(service.COLLECTION_NAME, vectors_config={"dense": models.VectorParams(
            size=2, distance=models.Distance.COSINE,
        )})
        qdrant.upsert(service.COLLECTION_NAME, [
            models.PointStruct(id=str(uuid4()), vector={"dense": [1.0, 0.0]}, payload={
                **rbac, "document_id": doc, "filename": f"{doc}.txt", "page_num": 1,
                "text": f"Policy evidence for {doc}.", "is_latest": True, "chunk_index": 0, "doc_family_id": doc,
            }) for doc in ("stable", "stale", "revoked", "changed")
        ])
        result = TestClient(main.app).post("/ask", headers={"x-ekip-service-key": key}, json={
            "query": "What does the policy say?", "rbac": rbac, "token": "reader-token", "request_id": "recheck",
        })
    finally:
        qdrant.close()

    if failure:
        assert result.status_code == 503
        assert result.json() == {"detail": "Document authorization is unavailable"}
        chat.assert_not_called()
        assert rerank.call_count == (1 if failure == "before-generation" else 0)
    else:
        assert result.status_code == 200, result.text
        assert {row.document_id for row in rerank.call_args.kwargs["chunks"]} == {"stable", "revoked", "changed"}
        prompt = chat.call_args.kwargs["messages"][-1]["content"]
        assert "stable.txt" in prompt
        assert all(f"{name}.txt" not in prompt + result.text for name in ("stale", "revoked", "changed"))
        assert result.json()["context_document_versions"] == {"stable": 1}
        assert [source["document_id"] for source in result.json()["sources"]] == ["stable"]
