"""Unit tests for the retrieval layer (Steps 4-5).

bm25_search is pure in-memory (rank-bm25); the RBAC filter test mocks the
Qdrant client so no live Qdrant is needed.
"""

import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch, MagicMock

import pytest

SVC_DIR = Path(__file__).resolve().parents[1]
if str(SVC_DIR) not in sys.path:
    sys.path.insert(0, str(SVC_DIR))

rank_bm25 = pytest.importorskip("rank_bm25", reason="rank-bm25 not installed")

from retrieval.sparse_search import bm25_search  # noqa: E402
from retrieval.schema import RBACContext, RetrievedChunk  # noqa: E402
from retrieval.hybrid_search import reciprocal_rank_fusion  # noqa: E402


def make_chunks(texts):
    return [
        {"chunk_id": f"c{i}", "document_id": "doc-1",
         "filename": "test.pdf", "page_num": i + 1, "text": t}
        for i, t in enumerate(texts)
    ]


def test_bm25_ranks_relevant_chunk_first():
    chunks = make_chunks([
        "RBAC enforcement policy access control before retrieval",
        "Quarterly revenue figures marketing budget allocation",
        "Employee onboarding schedule office seating arrangement",
    ])
    # NOTE: 3+ chunks are needed — with only 2 docs, rank-bm25 gives IDF
    # log(1)=0 to every term appearing in exactly one doc, so all scores
    # are 0 and bm25_search (correctly) returns [].
    results = bm25_search("what is RBAC policy", chunks, top_k=5)
    assert len(results) > 0
    assert results[0].chunk_id == "c0"  # RBAC chunk should be first


def test_zero_score_chunks_excluded():
    chunks = make_chunks(["completely unrelated topic"])
    results = bm25_search("quantum physics nuclear reactor", chunks, top_k=5)
    # Zero-score results should be excluded
    for r in results:
        assert r.score > 0


def test_bm25_returns_child_with_parent_metadata():
    chunks = make_chunks([
        "They expire after 45 days.",
        "Quarterly revenue is reviewed monthly.",
        "Office hours are Monday through Friday.",
    ])
    chunks[0].update({
        "parent_id": "parent-1",
        "parent_text": "Travel vouchers are issued for approved overnight trips. They expire after 45 days.",
        "section_title": "Travel voucher policy",
        "structure_type": "text",
    })

    results = bm25_search("travel vouchers expire after trip", chunks, top_k=3)

    assert results[0].chunk_id == "c0"
    assert results[0].parent_id == "parent-1"
    assert results[0].parent_text == chunks[0]["parent_text"]


def test_bm25_indexes_context_and_returns_original_chunk_text():
    chunks = make_chunks([
        "Access is granted to authorized staff.",
        "Quarterly revenue is reviewed monthly.",
        "Office hours are Monday through Friday.",
    ])
    chunks[0]["context"] = "The handbook section covers least privilege and role permissions."

    results = bm25_search("least privilege role permissions", chunks, top_k=3)

    assert results[0].chunk_id == "c0"
    assert results[0].text == "Access is granted to authorized staff."
    assert results[0].context == chunks[0]["context"]


def test_hybrid_fusion_preserves_parent_metadata():
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=1,
        text="They expire after 45 days.", parent_id="parent-1",
        parent_text="Travel vouchers expire 45 days after return.",
        section_title="Travel vouchers", structure_type="text", score=0.7, source="dense",
    )

    fused = reciprocal_rank_fusion([chunk], [], top_k=1)

    assert fused[0].parent_id == chunk.parent_id
    assert fused[0].parent_text == chunk.parent_text


def test_hybrid_fusion_preserves_chunk_context():
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=1,
        text="They expire after 45 days.", context="This policy section covers travel vouchers.",
        score=0.7, source="dense",
    )

    fused = reciprocal_rank_fusion([chunk], [], top_k=1)

    assert fused[0].context == chunk.context
    assert fused[0].text == chunk.text


def test_rbac_filter_uses_organization_and_custom_role_ids():
    qdrant_client = pytest.importorskip(
        "qdrant_client", reason="qdrant-client not installed"
    )
    with patch("retrieval.rbac_filter.get_client") as mock_client_fn:
        mock_client = MagicMock()
        mock_client_fn.return_value = mock_client
        mock_client.scroll.return_value = ([], None)

        from retrieval.rbac_filter import fetch_authorized_chunks

        rbac = RBACContext(
            org_id="org-1", workspace_id="ws-1",
            department_id="dept-1", role_id="role-manager",
            allowed_role_ids=["role-manager"],
        )
        fetch_authorized_chunks(rbac)

        call_kwargs = mock_client.scroll.call_args.kwargs
        conditions = call_kwargs["scroll_filter"].must
        fields = [c.key for c in conditions]
        assert "org_id" in fields
        assert "workspace_id" in fields
        assert "allowed_role_ids" in fields


def test_owner_filter_is_scoped_to_organization_and_workspace():
    pytest.importorskip("qdrant_client", reason="qdrant-client not installed")
    with patch("retrieval.rbac_filter.get_client") as mock_client_fn:
        mock_client = MagicMock()
        mock_client_fn.return_value = mock_client
        mock_client.scroll.return_value = ([], None)

        from retrieval.rbac_filter import fetch_authorized_chunks

        fetch_authorized_chunks(RBACContext(
            org_id="org-1",
            workspace_id="ws-1",
            department_id="dept-1",
            role_id="role-owner",
            is_owner=True,
            allowed_role_ids=[],
        ))

        conditions = mock_client.scroll.call_args.kwargs["scroll_filter"].must
        assert [condition.key for condition in conditions] == ["org_id", "workspace_id"]


@pytest.mark.parametrize(
    ("cap", "last_offset", "expected_limits"),
    [(10, None, [2, 2]), (3, None, [2, 1]), (3, 4, [2, 1])],
)
def test_rbac_filter_scrolls_authorized_pages(cap, last_offset, expected_limits, monkeypatch, caplog):
    pytest.importorskip("qdrant_client", reason="qdrant-client not installed")
    from retrieval import rbac_filter

    client = MagicMock()
    records = [SimpleNamespace(id=i, payload={"text": f"chunk {i}"}) for i in range(1, 4)]
    client.scroll.side_effect = [(records[:2], 3), (records[2:], last_offset)]
    monkeypatch.setattr(rbac_filter, "get_client", lambda: client)
    monkeypatch.setattr(rbac_filter, "SCROLL_PAGE_SIZE", 2)
    monkeypatch.setattr(rbac_filter, "MAX_AUTHORIZED_CHUNKS", cap)

    authorized = rbac_filter.fetch_authorized_chunks(RBACContext(
        org_id="org-1", workspace_id="ws-1", department_id="dept-1",
        role_id="role-manager", allowed_role_ids=["role-manager"],
    ))

    assert authorized == [{"text": f"chunk {i}", "chunk_id": i} for i in range(1, 4)]
    first, second = [call.kwargs for call in client.scroll.call_args_list]
    assert [first["offset"], second["offset"]] == [None, 3]
    assert [first["limit"], second["limit"]] == expected_limits
    assert first["scroll_filter"] == second["scroll_filter"]
    assert all(call["with_payload"] and not call["with_vectors"] for call in (first, second))
    warnings = [record.message for record in caplog.records if record.name == rbac_filter.__name__]
    assert warnings == (
        [f"Reached the authorized chunk cap of {cap} for workspace ws-1 with more chunks remaining"]
        if last_offset is not None else []
    )



def test_bm25_retrieves_a_match_beyond_5000_authorized_chunks(monkeypatch):
    from retrieval import rbac_filter

    records = [
        SimpleNamespace(id=i, payload={
            "text": "unique needle" if i == 5000 else "ordinary passage",
            "document_id": "doc-1",
            "filename": "test.pdf",
            "page_num": i + 1,
        })
        for i in range(5001)
    ]

    def scroll(*, offset, limit, **kwargs):
        start = offset or 0
        end = start + limit
        return records[start:end], end if end < len(records) else None

    client = MagicMock()
    client.scroll.side_effect = scroll
    monkeypatch.setattr(rbac_filter, "get_client", lambda: client)
    rbac = RBACContext(
        org_id="org-1", workspace_id="ws-1", department_id="dept-1",
        role_id="role-manager", allowed_role_ids=["role-manager"],
    )

    results = bm25_search("needle", rbac_filter.fetch_authorized_chunks(rbac), top_k=2)

    assert [result.chunk_id for result in results] == ["5000"]
    calls = [call.kwargs for call in client.scroll.call_args_list]
    assert [call["offset"] for call in calls] == [None, 1000, 2000, 3000, 4000, 5000]
    assert all(call["scroll_filter"] == calls[0]["scroll_filter"] for call in calls)
