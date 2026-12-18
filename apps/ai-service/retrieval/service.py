"""
Retrieval orchestrator — Steps 4, 5, and 6.

Exposes two public functions:

  sparse_retrieve(query, rbac, top_k)
      Step 4 + 5: RBAC filter → BM25. Used in v0.1 demo and as an
      internal building block for hybrid_retrieve.

  hybrid_retrieve(query, rbac, top_k)
      Step 6: RBAC filter → dense search + BM25 → RRF fusion.
      This is the primary retrieval function from v0.2 onwards.
      sparse_retrieve is kept for comparison / ablation only.

The reranker (Step 7) will wrap hybrid_retrieve — it calls this
function first, then re-scores the fused top-k with a cross-encoder.
"""

from concurrent.futures import ThreadPoolExecutor
from typing import List

from .schema import RBACContext, RetrievedChunk
from .rbac_filter import build_access_filter, fetch_authorized_chunks
from .sparse_search import bm25_search
from .hybrid_search import reciprocal_rank_fusion

# Dense search imports — embedder + Qdrant client live in the embeddings module.
# Retrieval calls into embeddings here; embeddings never calls into retrieval.
from embeddings.embedder import embed_texts
from embeddings.qdrant_client import COLLECTION_NAME, _retry_qdrant, get_client


# ── internal helper ───────────────────────────────────────────────────────────

def _dense_search(
    query: str,
    rbac: RBACContext,
    top_k: int,
    *,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
) -> List[RetrievedChunk]:
    """
    Embed the query and search Qdrant with an RBAC filter.
    Returns top_k results as RetrievedChunk objects (source="dense").

    Chat uses hybrid_retrieve. The Playground also calls this stage directly to show its candidates.
    """
    query_vector = embed_texts([query])[0]

    client = get_client()
    hits = _retry_qdrant(
        "search",
        client.search,
        collection_name = COLLECTION_NAME,
        query_vector    = query_vector,
        query_filter    = build_access_filter(rbac, within, document_ids),
        limit           = top_k,
        with_payload    = True,
    )

    results = []
    for hit in hits:
        p = hit.payload or {}
        results.append(
            RetrievedChunk(
                chunk_id    = str(hit.id),
                document_id = p.get("document_id", ""),
                filename    = p.get("filename", ""),
                page_num    = p.get("page_num", 0),
                text        = p.get("text", ""),
                parent_id   = p.get("parent_id"),
                parent_text = p.get("parent_text", ""),
                section_title = p.get("section_title"),
                structure_type = p.get("structure_type", "text"),
                context     = p.get("context", ""),
                score       = hit.score,
                sheet_name  = p.get("sheet_name"),
                cell_range  = p.get("cell_range"),
                coordinates = p.get("coordinates"),
                word_coordinates = p.get("word_coordinates"),
                source      = "dense",
            )
        )
    return results


# ── public API ────────────────────────────────────────────────────────────────

def sparse_retrieve(
    query: str,
    rbac: RBACContext,
    top_k: int = 10,
    *,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
) -> List[RetrievedChunk]:
    """
    Steps 4 + 5: RBAC filter → BM25 keyword search.
    Kept as a standalone function for the v0.1 demo and ablation testing.
    Not the primary retrieval path from v0.2 onwards.
    """
    authorized_chunks = fetch_authorized_chunks(rbac, within=within, document_ids=document_ids)
    return bm25_search(query, authorized_chunks, top_k=top_k)


def hybrid_retrieve(
    query: str,
    rbac: RBACContext,
    top_k: int = 10,
    rrf_candidate_k: int = 20,
    *,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
) -> List[RetrievedChunk]:
    """
    Step 6: Hybrid retrieval via Reciprocal Rank Fusion.

    Runs dense and sparse retrieval independently over the RBAC-filtered
    candidate set, then fuses their ranked lists with RRF.

    Args:
        query:           Natural language question from the user.
        rbac:            The requesting user's org/workspace/dept/role.
        top_k:           Final number of fused results to return.
                         The reranker (Step 7) will further reduce this.
        rrf_candidate_k: How many candidates each retriever fetches before
                         fusion. Larger = better recall for RRF at the cost
                         of slightly more compute. 20 is a safe default.
        within:          Additional access scope for a simulated principal.

    Returns:
        List of RetrievedChunk, scored by RRF, source="hybrid", length <= top_k.
    """
    # Both retrievers operate on the same RBAC-filtered candidate set.
    # Dense search re-enforces RBAC via Qdrant metadata filter (same fields).
    # BM25 re-enforces RBAC by only scoring against fetch_authorized_chunks output.
    # Both paths are independently correct — RRF just merges their rankings.

    extra_scope = {}
    if within is not None:
        extra_scope["within"] = within
    if document_ids is not None:
        extra_scope["document_ids"] = document_ids
    with ThreadPoolExecutor(max_workers=2) as executor:
        dense_future = executor.submit(_dense_search, query, rbac, rrf_candidate_k, **extra_scope)
        sparse_future = executor.submit(sparse_retrieve, query, rbac, rrf_candidate_k, **extra_scope)
        dense_results = dense_future.result()
        sparse_results = sparse_future.result()

    return reciprocal_rank_fusion(dense_results, sparse_results, top_k=top_k)
