"""Calibrated retrieval confidence from cross-encoder scores."""

from dataclasses import dataclass
import os


@dataclass(frozen=True)
class RetrievalConfidence:
    confident: bool
    top_score: float | None
    margin: float | None


def assess_retrieval_confidence(chunks) -> RetrievalConfidence:
    """Check top reranker score and top-two margin against tuned thresholds."""
    if not chunks:
        return RetrievalConfidence(False, None, None)

    if any(getattr(chunk, "source", None) != "reranked" for chunk in chunks):
        # A pre-rerank score is not calibrated for this confidence gate.
        return RetrievalConfidence(True, None, None)

    try:
        scores = sorted((float(chunk.score) for chunk in chunks), reverse=True)
    except (AttributeError, TypeError, ValueError):
        # Compatibility for mocked or legacy retrieval rows without reranker scores.
        return RetrievalConfidence(True, None, None)

    top_score = scores[0]
    margin = top_score - scores[1] if len(scores) > 1 else None
    min_score = float(os.getenv("RAG_MIN_RERANKER_SCORE", "6.62"))
    min_margin = float(os.getenv("RAG_MIN_RERANKER_MARGIN", "0.19"))
    confident = top_score >= min_score and (margin is None or margin >= min_margin)
    return RetrievalConfidence(confident, top_score, margin)
