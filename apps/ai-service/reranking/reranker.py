"""
Reranking — Step 7.

Takes the fused hybrid retrieval results (Step 6 RRF output) and
re-scores each chunk against the original query using a cross-encoder.

Why reranking is necessary
──────────────────────────
Both dense and sparse retrieval use BI-encoders — they embed the query
and each chunk independently, then compare vectors. This is fast but
imprecise: the model never sees the query and chunk together.

A cross-encoder sees the (query, chunk) pair jointly and produces a
much more accurate relevance score. It's too slow to run over thousands
of chunks, which is why we use it AFTER hybrid retrieval has already
narrowed the candidate set to a small top-k (typically 10–20).

Pipeline position
─────────────────
hybrid_retrieve(query, rbac, top_k=20)   ← Step 6
        ↓
rerank(query, chunks, top_n=5)           ← Step 7  (this module)
        ↓
Ollama LLM generation                    ← Step 8

Model choice
────────────
cross-encoder/ms-marco-MiniLM-L-6-v2
  - Trained on MS MARCO passage ranking (140M query-passage pairs)
  - 6-layer MiniLM — fast enough for real-time use on CPU or GPU
  - Scores are raw logits (not 0–1), higher = more relevant
  - Safe on RTX 3050 6GB alongside the embedding model
"""

from __future__ import annotations

import logging
import math
import os
from threading import Lock
from typing import List, TYPE_CHECKING

from retrieval.schema import RetrievedChunk

if TYPE_CHECKING:
    from sentence_transformers import CrossEncoder

# ── Model ────────────────────────────────────────────────────────────────────
_DEFAULT_MODEL = "cross-encoder/ms-marco-MiniLM-L-6-v2"
RERANKER_MODEL = os.getenv("RERANKER_MODEL", "").strip() or _DEFAULT_MODEL
MAX_PAIR_TOKENS = 512
RERANK_BATCH_SIZE = 16
_reranker: CrossEncoder | None = None
_model_lock = Lock()
logger = logging.getLogger(__name__)


def reranker_thresholds(model_name: str = RERANKER_MODEL) -> tuple[float, float]:
    rewrite = os.getenv("RERANKER_REWRITE_SCORE", "").strip()
    minimum = os.getenv("RERANKER_MIN_SCORE", "").strip()
    if model_name != _DEFAULT_MODEL and (not rewrite or not minimum):
        raise ValueError("A custom RERANKER_MODEL requires RERANKER_REWRITE_SCORE and RERANKER_MIN_SCORE")
    thresholds = float(rewrite or "-2.5"), float(minimum or "-6")
    if not all(map(math.isfinite, thresholds)) or thresholds[0] < thresholds[1]:
        raise ValueError("Reranker thresholds must be finite and the rewrite score must be at least the minimum score")
    return thresholds


def _get_reranker() -> CrossEncoder:
    """Lazy singleton loader — model loads on first rerank() call."""
    global _reranker
    with _model_lock:
        if _reranker is None:
            from sentence_transformers import CrossEncoder

            logger.info("Loading reranker %s", RERANKER_MODEL)
            try:
                model = CrossEncoder(
                    RERANKER_MODEL,
                    max_length=MAX_PAIR_TOKENS,
                    device="cpu",
                    local_files_only=True,
                    model_kwargs={"low_cpu_mem_usage": False},
                )
            except (OSError, ValueError):
                if os.getenv("EKIP_OFFLINE") == "1":
                    raise
                model = CrossEncoder(
                    RERANKER_MODEL,
                    max_length=MAX_PAIR_TOKENS,
                    device="cpu",
                    model_kwargs={"low_cpu_mem_usage": False},
                )
            if model.config.num_labels != 1:
                raise ValueError("RERANKER_MODEL must produce a single relevance score per pair")
            _reranker = model
        return _reranker


def _passage_text(chunk: RetrievedChunk, tokenizer, budget: int) -> str:
    body = chunk.text.strip()
    passage = chunk.retrieval_text.strip() or f"{chunk.context}\n{body}".strip()
    passage_tokens = tokenizer.encode(passage, add_special_tokens=False)
    if len(passage_tokens) <= budget:
        return passage
    if not body or not passage.endswith(body):
        return tokenizer.decode(passage_tokens[:budget])
    body_tokens = tokenizer.encode(body, add_special_tokens=False)
    if len(body_tokens) >= budget:
        return tokenizer.decode(body_tokens[:budget])
    header = tokenizer.encode(passage[:-len(body)].strip(), add_special_tokens=False)
    return f"{tokenizer.decode(header[:budget - len(body_tokens)])}\n{body}".strip()


def rerank(
    query: str,
    chunks: List[RetrievedChunk],
    top_n: int = 5,
) -> List[RetrievedChunk]:
    """
    Re-score a list of retrieved chunks against the query using a
    cross-encoder, then return the top_n most relevant chunks.

    Args:
        query:   The original natural language question from the user.
        chunks:  Hybrid retrieval results (Step 6 output). Order does
                 not matter — all chunks are scored independently.
        top_n:   Number of chunks to return after reranking.
                 Should be <= len(chunks). Typically 3–5 for LLM context.

    Returns:
        A new list of RetrievedChunk, re-scored with the cross-encoder
        logit score, sorted descending, length = min(top_n, len(chunks)).
        source is set to "reranked".

    Notes:
        - Scores are raw logits — higher is more relevant, no fixed range.
        - An empty chunks list returns an empty list without model inference.
        - If top_n > len(chunks), all chunks are returned (no padding).
    """
    if not chunks:
        return []

    model = _get_reranker()

    # Reserve room for the passage and pair separators before scoring.
    tokenizer = model.tokenizer
    pair_budget = MAX_PAIR_TOKENS - tokenizer.num_special_tokens_to_add(pair=True)
    query_tokens = tokenizer.encode(query, add_special_tokens=False)
    if len(query_tokens) > pair_budget // 2:
        query_tokens = query_tokens[:pair_budget // 2]
        query = tokenizer.decode(query_tokens)
    passage_budget = pair_budget - len(query_tokens)
    pairs = [(query, _passage_text(chunk, tokenizer, passage_budget)) for chunk in chunks]

    # scores is a numpy array of raw logits, one per pair
    # The routing thresholds are raw logits. Never apply a sigmoid.
    scores = model.predict(pairs, batch_size=RERANK_BATCH_SIZE, show_progress_bar=False,
                           activation_fct=lambda score: score)

    # Attach scores and sort descending
    scored = sorted(
        zip(scores, chunks),
        key=lambda x: x[0],
        reverse=True,
    )

    return [chunk.model_copy(update={"score": float(score), "source": "reranked"})
            for score, chunk in scored[:top_n]]
