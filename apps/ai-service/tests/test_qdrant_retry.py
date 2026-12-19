from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from httpx import ConnectError
from qdrant_client.http.exceptions import ResponseHandlingException

from chunking.schema import Chunk
from embeddings import qdrant_client
from embeddings import service as embeddings_service
from embeddings.rbac_schema import RBACMetadata
from retrieval import service as retrieval_service
from retrieval.schema import RBACContext


@pytest.fixture
def qdrant(monkeypatch, stub_sparse_index):
    client = Mock()
    monkeypatch.setattr(qdrant_client, "QDRANT_MAX_RETRIES", 1)
    monkeypatch.setattr("time.sleep", Mock())
    monkeypatch.setattr(embeddings_service, "ensure_collection", Mock())
    monkeypatch.setattr(embeddings_service, "get_write_client", lambda: client)
    monkeypatch.setattr(retrieval_service, "get_client", lambda: client)
    monkeypatch.setattr(embeddings_service, "embed_texts", Mock(return_value=[[0.1, 0.2]]))
    monkeypatch.setattr(embeddings_service, "refresh_latest", Mock())
    monkeypatch.setattr(retrieval_service, "embed_queries", Mock(return_value=[[0.1, 0.2]]))
    return client


def test_upsert_retries_with_the_same_points(qdrant):
    qdrant.upsert.side_effect = [
        ResponseHandlingException(ConnectError("connection dropped")),
        None,
    ]
    chunk = Chunk(
        document_id="doc-1",
        filename="example.pdf",
        file_type="pdf",
        page_num=1,
        chunk_index=0,
        text="example",
    )
    rbac = RBACMetadata(
        org_id="org-1",
        workspace_id="workspace-1",
        department_id="dept-1",
        allowed_role_ids=["role-1"],
        uploaded_by="user-1",
    )

    assert embeddings_service.embed_and_upsert([chunk], rbac) == 1

    first_attempt, retry = qdrant.upsert.call_args_list
    assert retry == first_attempt
    assert retry.kwargs["points"][0].id == chunk.chunk_id
    embeddings_service.embed_texts.assert_called_once_with([chunk.text])


def test_parent_payload_stays_with_its_authorized_child(qdrant):
    chunk = Chunk(
        document_id="doc-parent", filename="guide.pdf", file_type="pdf", page_num=3,
        chunk_index=1, text="They expire after 45 days.", parent_id="parent-1",
        parent_text="Travel voucher policy. Accommodation vouchers are issued to staff. They expire after 45 days.",
        section_title="Travel voucher policy", structure_type="text",
    )
    rbac = RBACMetadata(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        allowed_role_ids=["role-1"], uploaded_by="user-1",
    )

    embeddings_service.embed_and_upsert([chunk], rbac)

    payload = qdrant.upsert.call_args.kwargs["points"][0].payload
    assert payload["text"] == chunk.text
    assert payload["parent_id"] == chunk.parent_id
    assert payload["parent_text"] == chunk.parent_text
    assert payload["section_title"] == chunk.section_title
    assert payload["structure_type"] == chunk.structure_type
    assert payload["allowed_role_ids"] == ["role-1"]


def test_context_is_embedded_but_payload_keeps_raw_chunk(qdrant):
    chunk = Chunk(
        document_id="doc-1", filename="example.pdf", file_type="pdf", page_num=1,
        chunk_index=0, text="Access is granted to authorized staff.",
        context="The handbook section covers role permissions.",
    )
    rbac = RBACMetadata(
        org_id="org-1", workspace_id="workspace-1", department_id="dept-1",
        allowed_role_ids=["role-1"], uploaded_by="user-1",
    )

    embeddings_service.embed_and_upsert([chunk], rbac)

    embeddings_service.embed_texts.assert_called_once_with([
        "The handbook section covers role permissions.\nAccess is granted to authorized staff."
    ])
    payload = qdrant.upsert.call_args.kwargs["points"][0].payload
    assert payload["text"] == chunk.text
    assert payload["context"] == chunk.context


@pytest.mark.parametrize("recovers", [True, False])
def test_search_retries_with_the_same_filter(qdrant, recovers):
    error = ResponseHandlingException(ConnectError("connection dropped"))
    qdrant.query_points.side_effect = [error, SimpleNamespace(points=[]) if recovers else error]
    rbac = RBACContext(
        org_id="org-1",
        workspace_id="workspace-1",
        department_id="dept-1",
        department_ids=["dept-1"],
        role_id="role-1",
        allowed_role_ids=["role-1"],
    )

    if recovers:
        assert retrieval_service._dense_search("example", rbac, top_k=5) == []
    else:
        with pytest.raises(ResponseHandlingException) as exc:
            retrieval_service._dense_search("example", rbac, top_k=5)
        assert exc.value is error

    first_attempt, retry = qdrant.query_points.call_args_list
    assert retry == first_attempt
    assert {condition.key for condition in retry.kwargs["query_filter"].must} == {
        "org_id", "workspace_id", "department_id", "allowed_role_ids",
    }
    retrieval_service.embed_queries.assert_called_once_with(["example"])
