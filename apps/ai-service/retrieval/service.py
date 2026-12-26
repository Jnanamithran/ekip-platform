"""Qdrant hybrid retrieval and individual retrieval branches."""
from typing import List
from qdrant_client import models as qm

from .schema import RBACContext, RetrievedChunk
from .rbac_filter import build_access_filter, fetch_authorized_chunks
from .sparse_search import bm25_search
from embeddings.embedder import embed_queries, sparse_vectors
from embeddings.qdrant_client import COLLECTION_NAME, _retry_qdrant, get_client
from embeddings.versions import field


def from_point(hit, source="hybrid"):
    data = {"filename": "", "page_num": 0, **(hit.payload or {})}
    if data.get("version_num") is not None:
        data["version"] = str(data["version_num"])
    data.update(chunk_id=str(hit.id), score=getattr(hit, "score", 0.0), source=source)
    return RetrievedChunk.model_validate(data)


def _dense_search(query, rbac, top_k, *, within=None, document_ids=None, versions=None, include_unversioned=False):
    access = build_access_filter(rbac, within, document_ids, versions, include_unversioned)
    hits = _retry_qdrant(
        "dense", get_client().query_points, collection_name=COLLECTION_NAME,
        query=embed_queries([query])[0], using="dense", query_filter=access, limit=top_k,
    )
    return [from_point(hit, "dense") for hit in hits.points]


def sparse_retrieve(
    query: str,
    rbac: RBACContext,
    top_k: int = 10,
    *,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
    versions: list[str] | None = None,
    include_unversioned: bool = False,
) -> List[RetrievedChunk]:
    """Retrieve keyword matches using Qdrant's persisted sparse index (no 10k chunk cap)."""
    sparse = sparse_vectors([query], query=True)[0]
    if not sparse.indices:
        return []
    access = build_access_filter(rbac, within, document_ids, versions, include_unversioned)
    hits = _retry_qdrant(
        "sparse", get_client().query_points, collection_name=COLLECTION_NAME,
        query=sparse, using="sparse", query_filter=access, limit=top_k,
        with_payload=True, with_vectors=False,
    )
    return [from_point(hit, "sparse") for hit in hits.points]


def hybrid_retrieve(
    query: str, rbac: RBACContext, top_k=10, rrf_candidate_k=40, *,
    within=None, document_ids=None, versions=None, include_unversioned=False,
    vectors=None, version_filter=None,
):
    access = build_access_filter(rbac, within, document_ids, versions, include_unversioned)
    if version_filter is not None:
        access = qm.Filter(must=[access, version_filter])
    dense, sparse = vectors or (embed_queries([query])[0], sparse_vectors([query], query=True)[0])
    branches = [qm.Prefetch(query=dense, using="dense", filter=access, limit=rrf_candidate_k)]
    if sparse.indices:
        branches.append(qm.Prefetch(query=sparse, using="sparse", filter=access, limit=rrf_candidate_k))
    hits = _retry_qdrant(
        "hybrid", get_client().query_points, collection_name=COLLECTION_NAME,
        prefetch=branches, query=qm.FusionQuery(fusion=qm.Fusion.RRF), query_filter=access,
        limit=top_k, with_payload=True, with_vectors=False,
    )
    return [from_point(hit) for hit in hits.points]


def fetch_neighbors(rbac, ranked):
    clauses = []
    for chunk in ranked[:2]:
        indices = [i for i in (chunk.chunk_index - 1, chunk.chunk_index + 1) if i >= 0]
        clauses.append(qm.Filter(must=[
            field("document_id", chunk.document_id),
            qm.FieldCondition(key="chunk_index", match=qm.MatchAny(any=indices)),
        ]))
    if not clauses:
        return {}
    points, _ = get_client().scroll(
        collection_name=COLLECTION_NAME,
        scroll_filter=qm.Filter(must=[build_access_filter(rbac), qm.Filter(should=clauses)]),
        limit=4, with_payload=True, with_vectors=False,
    )
    return {(c.document_id, c.chunk_index): c for c in map(from_point, points)}
