"""
Dense embedding generator using Sentence Transformers.
Model is loaded ONCE as a module-level singleton — loading it per-request
would be a severe performance hit (model load takes seconds; inference
takes milliseconds).

Model: BAAI/bge-small-en-v1.5
  - 384-dim output vectors
  - Chosen for VRAM headroom: this service also runs a cross-encoder
    reranker (Step 7) and shares a GPU with Ollama (Step 8) — a heavier
    model (e.g. mpnet, 768-dim) would create memory pressure across the
    three concurrently-loaded models.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import List
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

MODEL_NAME = os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5").strip() or "BAAI/bge-small-en-v1.5"
VECTOR_SIZE = int(os.getenv("EMBEDDING_VECTOR_SIZE", "384"))
EMBEDDING_BATCH_SIZE = int(os.getenv("EMBEDDING_BATCH_SIZE", "64"))
_DEFAULT_QUERY_PREFIX = (
    "Represent this sentence for searching relevant passages: "
    if "bge-" in MODEL_NAME.lower()
    else ""
)
QUERY_PREFIX = os.getenv("EMBEDDING_QUERY_PREFIX", _DEFAULT_QUERY_PREFIX)

_model: SentenceTransformer | None = None


def get_model() -> SentenceTransformer:
    global _model
    if _model is None:
        from sentence_transformers import SentenceTransformer

        try:
            _model = SentenceTransformer(MODEL_NAME, device="cpu", local_files_only=True)
        except (OSError, ValueError):
            _model = SentenceTransformer(MODEL_NAME, device="cpu")
    return _model


def embed_texts(texts: List[str]) -> List[List[float]]:
    """
    Batch-embeds a list of texts. Always batch instead of calling
    per-chunk in a loop — sentence-transformers is significantly faster
    with batched inference than repeated single-item calls.
    """
    if not texts:
        return []

    model = get_model()
    vectors = model.encode(
        texts,
        batch_size=EMBEDDING_BATCH_SIZE,
        show_progress_bar=False,
        convert_to_numpy=True,
        device="cpu",
    )
    return vectors.tolist()


def embed_queries(queries: List[str]) -> List[List[float]]:
    """Apply the configured retrieval instruction prefix to query vectors only."""
    if not QUERY_PREFIX:
        return embed_texts(queries)
    return embed_texts([QUERY_PREFIX + query for query in queries])


@lru_cache(maxsize=1)
def sparse_model():
    from fastembed import SparseTextEmbedding
    try:
        return SparseTextEmbedding("Qdrant/bm25", providers=["CPUExecutionProvider"], local_files_only=True)
    except (OSError, ValueError):
        if os.getenv("EKIP_OFFLINE") == "1":
            raise
        return SparseTextEmbedding("Qdrant/bm25", providers=["CPUExecutionProvider"])


def sparse_vectors(texts, *, query=False):
    from qdrant_client.models import SparseVector
    model = sparse_model()
    embeddings = model.query_embed(texts) if query else model.embed(texts, batch_size=64)
    return [SparseVector(indices=item.indices.tolist(), values=item.values.tolist()) for item in embeddings]
