from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient, models

import main
from generation import generator
from retrieval import rbac_filter, service


KEY = "permission-simulator-test-service-key"
CALLER = {
    "org_id": "org", "workspace_id": "workspace", "department_id": "ops",
    "department_ids": ["ops", "finance"], "role_id": "manager", "allowed_role_ids": ["manager"],
}
SELECTED = {**CALLER, "role_id": "analyst", "allowed_role_ids": ["analyst"]}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", KEY)
    return TestClient(main.app)


def test_simulation_searches_both_scopes_and_never_calls_generation(client, monkeypatch):
    model_call = Mock(side_effect=AssertionError("Simulator must never call Ollama"))
    generate = Mock(side_effect=AssertionError("Simulator must never generate"))
    visual = Mock(side_effect=AssertionError("Simulator must never call visual QA"))
    monkeypatch.setattr(generator.OLLAMA_CLIENT, "chat", model_call)
    monkeypatch.setattr(main, "generate_answer", generate)
    monkeypatch.setattr(main, "run_visual_pipeline", visual)
    qdrant = QdrantClient(":memory:")
    try:
        qdrant.create_collection(service.COLLECTION_NAME, vectors_config={"dense": models.VectorParams(
            size=2, distance=models.Distance.COSINE,
        )})
        monkeypatch.setattr(service, "get_client", lambda: qdrant)
        monkeypatch.setattr(rbac_filter, "get_client", lambda: qdrant)
        monkeypatch.setattr(service, "embed_queries", lambda _: [[1.0, 0.0]])
        rows = [
            ("allowed", "finance", "workspace", ["analyst", "manager"]),
            ("analyst-only", "finance", "workspace", ["analyst"]),
            ("manager-only", "finance", "workspace", ["manager"]),
            ("foreign", "finance", "other", ["analyst", "manager"]),
        ]
        monkeypatch.setattr(service, "sparse_vectors", lambda *_a, **_k: [models.SparseVector(indices=[], values=[])])
        qdrant.upsert(service.COLLECTION_NAME, [
            models.PointStruct(id=str(uuid4()), vector={"dense": [1.0, 0.0]}, payload={
                "document_id": name, "filename": f"{name}.xlsx", "page_num": 2, "sheet_name": "Docs",
                "text": f"Verification — {name}", "org_id": "org", "workspace_id": workspace,
                "department_id": department, "allowed_role_ids": roles,
            }) for name, department, workspace, roles in rows
        ])
        response = client.post("/permission-simulator/retrieve", headers={"x-ekip-service-key": KEY}, json={
            "query": "Verification", "rbac": SELECTED, "caller_rbac": CALLER,
        })
        assert response.status_code == 200, response.text
        assert set(response.json()) == {"chunks"}
        [chunk] = response.json()["chunks"]
        assert (chunk["document_id"], chunk["page_num"], chunk["sheet_name"]) == ("allowed", 2, "Docs")
        model_call.assert_not_called()
        generate.assert_not_called()
        visual.assert_not_called()
    finally:
        qdrant.close()


def test_simulation_rejects_untrusted_or_cross_workspace_scope(client, monkeypatch):
    retrieve = Mock()
    monkeypatch.setattr(main, "hybrid_retrieve", retrieve)
    body = {"query": "Verification", "rbac": SELECTED, "caller_rbac": CALLER}
    assert client.post("/permission-simulator/retrieve", json=body).status_code == 401
    foreign = {**body, "rbac": {**SELECTED, "workspace_id": "foreign"}}
    assert client.post("/permission-simulator/retrieve", headers={"x-ekip-service-key": KEY}, json=foreign).status_code == 403
    retrieve.assert_not_called()
