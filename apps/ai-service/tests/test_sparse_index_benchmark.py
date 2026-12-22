import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

SERVICE_ROOT = Path(__file__).resolve().parents[1]
BENCHMARK_ROOT = SERVICE_ROOT / "benchmarks" / "sparse_index"
sys.path.insert(0, str(BENCHMARK_ROOT))

import benchmark  # noqa: E402
from embeddings import qdrant_client  # noqa: E402


def test_rbac_filter_covers_tenant_workspace_department_and_roles():
    query_filter = benchmark.build_filter("role-employee", "people")
    conditions = {item["key"]: item["match"] for item in query_filter["must"]}

    assert conditions["org_id"] == {"value": "benchmark-org"}
    assert conditions["workspace_id"] == {"value": "benchmark-workspace"}
    assert conditions["department_id"] == {"value": "people"}
    assert conditions["allowed_role_ids"] == {"any": ["role-employee"]}
    assert query_filter["must_not"] == [{"key": "index_pending", "match": {"value": True}}]


def test_sparse_query_scopes_idf_statistics_to_the_authorized_filter():
    qdrant = Mock()
    qdrant.post.return_value.json.return_value = {"result": {"points": []}}

    benchmark.qdrant_query(
        qdrant, "fixture", "native_sparse", "leave carryover", "role-employee", "people",
        benchmark.vocabulary_for(["leave carryover"]),
    )

    body = qdrant.post.call_args.kwargs["json"]
    assert body["filter"] == body["params"]["idf"]["corpus"]
    assert body["using"] == "native_bm25"


def test_per_query_baseline_filters_before_building_bm25_candidates():
    assert benchmark.authorized_passages("role-employee", "people") == [
        item for item in benchmark.PASSAGES
        if item["department_id"] == "people" and "role-employee" in item["roles"]
    ]
    assert [item["id"] for item in benchmark.authorized_passages("role-executive", "executive")] == [
        "restricted-project",
    ]
    assert benchmark.per_query_bm25("vacation carry forward days", "role-employee", "people", 3)[0] == "leave-policy"
    assert benchmark.per_query_bm25("damaged laptop replacement ticket", "role-employee", "it", 3)[0] == "laptop-replacement"


def test_existing_qdrant_collection_gets_missing_rbac_payload_indexes(monkeypatch):
    client = Mock()
    client.get_collections.return_value.collections = [SimpleNamespace(name=qdrant_client.COLLECTION_NAME)]
    client.get_collection.return_value.payload_schema = {"org_id": object()}
    client.get_collection.return_value.config.params.vectors = {"dense": SimpleNamespace(size=qdrant_client.VECTOR_SIZE)}
    monkeypatch.setattr(qdrant_client, "get_client", lambda: client)
    monkeypatch.setattr(qdrant_client, "get_write_client", lambda: client)

    qdrant_client.ensure_collection()

    indexed_fields = {call.kwargs["field_name"] for call in client.create_payload_index.call_args_list}
    assert indexed_fields == set(qdrant_client.RBAC_PAYLOAD_INDEXES) - {"org_id"}
    assert "allowed_role_ids" in indexed_fields
    assert "workspace_id" in indexed_fields


def test_incompatible_qdrant_dimensions_preserve_existing_collection(monkeypatch):
    client = Mock()
    client.get_collections.return_value.collections = [SimpleNamespace(name=qdrant_client.COLLECTION_NAME)]
    client.get_collection.return_value.config.params.vectors = {"dense": SimpleNamespace(size=qdrant_client.VECTOR_SIZE + 1)}
    monkeypatch.setattr(qdrant_client, "get_client", lambda: client)
    monkeypatch.setattr(qdrant_client, "get_write_client", lambda: client)

    with pytest.raises(ValueError, match="Re-index documents into a compatible collection"):
        qdrant_client.ensure_collection()

    client.create_collection.assert_not_called()
    client.create_payload_index.assert_not_called()
    client.delete_collection.assert_not_called()


@pytest.mark.skipif(not os.getenv("QDRANT_INTEGRATION_URL"), reason="requires pinned Qdrant 1.20.0 service")
def test_qdrant_sparse_comparison_permission_delete_and_rebuild_lifecycle():
    result = benchmark.run(os.environ["QDRANT_INTEGRATION_URL"], repeats=1)

    assert result["config"]["qdrant_server"] == "1.20.0"
    assert result["lifecycle"] == {
        "pre_scoring_rbac": "passed",
        "permission_grant_revoke": "passed",
        "deletion": "passed",
        "text_index_rebuild": "passed",
    }
