"""
Hybrid Retrieval — Step 6.

Combines dense (semantic) and sparse (BM25) retrieval results using
Reciprocal Rank Fusion (RRF). Neither method alone is sufficient:

  Dense   — finds semantically similar chunks even when exact words differ.
             Weak on precise keyword matches and rare terms.
  Sparse  — finds exact keyword matches. Weak on paraphrasing and synonyms.
  RRF     — merges both ranked lists into one superior ranking without
             needing to normalise raw scores (which differ wildly between
             cosine similarity and BM25). Score is purely rank-based.

RRF formula for a chunk c across ranked lists L1, L2, ...:
    rrf_score(c) = Σ  1 / (k + rank(c, Lᵢ))
where k=60 is the standard smoothing constant (from the original RRF paper).
A higher combined score = higher rank in the final merged list.

RBAC is NOT re-enforced here — it was already enforced before both
input lists were produced. This module only touches chunks that were
already authorised; it does not add or remove any.
"""

from typing import List, Dict
from .schema import RetrievedChunk

# Standard RRF smoothing constant (Cormack et al., 2009).
# k=60 is the widely accepted default — do not change without benchmarking.
RRF_K = 60


def _rrf_score(rank: int, k: int = RRF_K) -> float:
    """Score for a single chunk at a given 1-based rank in one list."""
    return 1.0 / (k + rank)


def reciprocal_rank_fusion(
    dense_results: List[RetrievedChunk],
    sparse_results: List[RetrievedChunk],
    top_k: int = 10,
    *,
    dense_weight: float = 1.0,
    sparse_weight: float = 1.0,
) -> List[RetrievedChunk]:
    """
    Fuse dense and sparse result lists with RRF.

    Args:
        dense_results:  Ranked chunks from vector (semantic) search.
                        chunk.source must be "dense".
        sparse_results: Ranked chunks from BM25 keyword search.
                        chunk.source must be "sparse".
        top_k:          Number of results to return after fusion.

    Returns:
        A new list of RetrievedChunk objects, re-scored with their RRF
        score and re-ranked. source is set to "hybrid".
        Length is min(top_k, total unique chunks across both lists).
    """
    # ── accumulate RRF scores keyed by chunk_id ───────────────────────────
    rrf_scores: Dict[str, float] = {}

    # Store the best payload we've seen for each chunk_id so we can
    # reconstruct a RetrievedChunk after scoring.
    chunk_payloads: Dict[str, RetrievedChunk] = {}

    for ranking, weight in ((dense_results, dense_weight), (sparse_results, sparse_weight)):
        if weight == 0:
            continue
        for rank, chunk in enumerate(ranking, start=1):
            chunk_id = chunk.chunk_id
            rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + weight * _rrf_score(rank)
            chunk_payloads.setdefault(chunk_id, chunk)

    # ── sort by descending RRF score ──────────────────────────────────────
    ranked_ids = sorted(rrf_scores, key=lambda cid: rrf_scores[cid], reverse=True)

    # ── build output list ─────────────────────────────────────────────────
    fused: List[RetrievedChunk] = []
    for chunk_id in ranked_ids[:top_k]:
        original = chunk_payloads[chunk_id]
        fused.append(
            RetrievedChunk(
                chunk_id    = original.chunk_id,
                document_id = original.document_id,
                filename    = original.filename,
                version     = original.version,
                page_num    = original.page_num,
                chunk_index = original.chunk_index,
                text        = original.text,
                retrieval_text = original.retrieval_text,
                parent_id   = original.parent_id,
                parent_text = original.parent_text,
                section_title = original.section_title,
                structure_type = original.structure_type,
                context     = original.context,
                score       = round(rrf_scores[chunk_id], 6),  # RRF score replaces raw score
                sheet_name  = original.sheet_name,
                cell_range  = original.cell_range,
                coordinates = original.coordinates,
                word_coordinates = original.word_coordinates,
                source      = "hybrid",   # marks this as a fused result
            )
        )

    return fused
