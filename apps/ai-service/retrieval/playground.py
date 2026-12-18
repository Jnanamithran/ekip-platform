"""Run a request-scoped text RAG trace over two intersecting access scopes."""

import asyncio
from dataclasses import asdict
from time import perf_counter

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from citations.extractor import extract_citations
from generation.generator import MAX_CONTEXT_CHUNKS, SYSTEM_PROMPT, generate_answer
from reranking.reranker import rerank
from .hybrid_search import reciprocal_rank_fusion
from .schema import RBACContext
from .service import _dense_search, sparse_retrieve


class PlaygroundSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

    candidate_k: int = Field(20, ge=1, le=40)
    top_k: int = Field(12, ge=1, le=40)
    context_k: int = Field(MAX_CONTEXT_CHUNKS, ge=1, le=MAX_CONTEXT_CHUNKS)
    dense_weight: float = Field(1, ge=0, le=5)
    bm25_weight: float = Field(1, ge=0, le=5)
    min_dense_score: float | None = Field(None, ge=-1, le=1)
    min_bm25_score: float | None = Field(None, ge=0)
    min_reranker_score: float | None = None

    @model_validator(mode="after")
    def check_limits(self):
        if not self.context_k <= self.top_k <= self.candidate_k:
            raise ValueError("Context count must be at most top-k, and top-k at most candidates per retriever")
        if self.dense_weight == self.bm25_weight == 0:
            raise ValueError("At least one fusion weight must be positive")
        return self


def _timed(operation, *args, **kwargs):
    started = perf_counter()
    result = operation(*args, **kwargs)
    return result, (perf_counter() - started) * 1000


async def run_playground(query: str, rbac: RBACContext, caller: RBACContext, settings: PlaygroundSettings, authorize):
    started = perf_counter()
    timings = {}
    (dense, timings["dense"]), (bm25, timings["bm25"]) = await asyncio.gather(
        asyncio.to_thread(_timed, _dense_search, query, rbac, settings.candidate_k, within=caller),
        asyncio.to_thread(_timed, sparse_retrieve, query, rbac, settings.candidate_k, within=caller),
    )

    access_started = perf_counter()
    initial = await authorize(sorted({chunk.document_id for chunk in dense + bm25 if chunk.document_id}))
    timings["authorize"] = (perf_counter() - access_started) * 1000
    dense = [chunk for chunk in dense if chunk.document_id in initial]
    bm25 = [chunk for chunk in bm25 if chunk.document_id in initial]
    supersession = rbac.index_scope.matched_supersession(initial) if rbac.index_scope else {}
    if supersession:
        replaced = set(supersession.values())
        dense = [chunk for chunk in dense if chunk.document_id not in replaced]
        bm25 = [chunk for chunk in bm25 if chunk.document_id not in replaced]
    visible_ids = sorted({chunk.document_id for chunk in dense + bm25} | supersession.keys())

    fused, timings["rrf"] = _timed(
        reciprocal_rank_fusion,
        [chunk for chunk in dense if settings.min_dense_score is None or chunk.score >= settings.min_dense_score],
        [chunk for chunk in bm25 if settings.min_bm25_score is None or chunk.score >= settings.min_bm25_score],
        top_k=settings.top_k, dense_weight=settings.dense_weight, sparse_weight=settings.bm25_weight,
    )
    ranked, timings["reranker"] = await asyncio.to_thread(_timed, rerank, query, fused, len(fused))

    access_started = perf_counter()
    latest = await authorize(visible_ids)
    timings["reauthorize"] = (perf_counter() - access_started) * 1000
    if any(initial[doc_id] != latest.get(doc_id) for doc_id in visible_ids):
        raise HTTPException(409, "Document access changed while the query was running")

    selected = [
        chunk for chunk in ranked
        if settings.min_reranker_score is None or chunk.score >= settings.min_reranker_score
    ][:settings.context_k]
    generated, timings["generation"] = await asyncio.to_thread(_timed, generate_answer, query, selected)
    cited, timings["citations"] = _timed(extract_citations, generated, query)
    access_started = perf_counter()
    final = await authorize(visible_ids)
    timings["release_check"] = (perf_counter() - access_started) * 1000
    if any(initial[doc_id] != final.get(doc_id) for doc_id in visible_ids):
        raise HTTPException(409, "Document access changed while the query was running")
    timings["total"] = (perf_counter() - started) * 1000
    return {
        "stages": {"dense": dense, "bm25": bm25, "rrf": fused, "reranker": ranked},
        "context_chunk_ids": [chunk.chunk_id for chunk in generated.context_chunks],
        "context_document_versions": {doc_id: initial[doc_id] for doc_id in visible_ids},
        "prompt": {"system": SYSTEM_PROMPT, "user": generated.prompt} if generated.prompt else None,
        "answer": cited.answer,
        "sources": [
            {**asdict(citation), **(
                {"version_number": rbac.index_scope.editions.get(citation.document_id)} if rbac.index_scope else {}
            )} for citation in cited.citations
        ],
        "conflict": cited.conflict,
        "model": cited.model,
        "settings": settings,
        "token_counts": {
            "prompt": generated.prompt_tokens,
            "output": generated.output_tokens,
        },
        "timings_ms": {name: round(ms, 2) for name, ms in timings.items()},
    }
