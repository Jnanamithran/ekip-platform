"""
Embedding orchestrator.
Takes chunks (from the chunking module) + RBAC metadata (from the caller —
the Node backend, which knows the uploader's org/workspace/dept context),
generates dense vectors, and upserts into Qdrant with the full payload.

This is the point where RBAC metadata gets permanently attached to each
vector. There is no "add RBAC later" path — it's baked in at write time,
enforcing the platform's core rule that authorization is structural, not
a filter bolted on after retrieval.
"""

import logging
import uuid
from time import perf_counter
from typing import Callable, List, Optional, TYPE_CHECKING
from qdrant_client.models import PointStruct

from .embedder import embed_texts, sparse_vectors
from .versions import family_id, refresh_latest, version_number
from .qdrant_client import COLLECTION_NAME, _retry_qdrant, ensure_collection, get_write_client
from .rbac_schema import RBACMetadata

if TYPE_CHECKING:
    from chunking.schema import Chunk

UPSERT_BATCH_SIZE = 128
logger = logging.getLogger(__name__)


def embed_and_upsert(
    chunks: List["Chunk"],
    rbac: RBACMetadata,
    progress_callback: Optional[Callable[[str], None]] = None,
    index_version: Optional[str] = None,
    index_pending: bool = False,
    created_at: str | None = None,
) -> int:
    """
    Embeds all chunks and upserts them into Qdrant with RBAC + citation
    metadata attached. Writes in batches of up to 128 points and returns
    the total number of points written.
    """
    if not chunks:
        return 0

    ensure_collection()

    texts = [
        getattr(c, "retrieval_text", "")
        or f"{getattr(c, 'context', '').strip()}\n{c.text}".strip()
        for c in chunks
    ]
    embedding_started = perf_counter()
    vectors = embed_texts(texts)
    sparse = sparse_vectors(texts)
    logger.info(
        "Embedding batch complete chunks=%d elapsed_ms=%d device=cpu",
        len(chunks), round((perf_counter() - embedding_started) * 1000),
    )

    points = []
    for chunk, dense, bm25 in zip(chunks, vectors, sparse, strict=True):
        vector = {"dense": dense, "sparse": bm25}
        payload = {
            # citation fields (Step 9 needs these to trace an answer back)
            "document_id": chunk.document_id,
            "index_version": index_version or chunk.document_id,
            "filename": chunk.filename,
            "file_type": chunk.file_type,
            "page_num": chunk.page_num,
            "chunk_index": chunk.chunk_index,
            "text": chunk.text,
            "retrieval_text": getattr(chunk, "retrieval_text", "") or chunk.text,
            "version": getattr(chunk, "version", None),
            "version_num": version_number(getattr(chunk, "version", None)),
            "doc_family_id": family_id(chunk.filename),
            "created_at": created_at,
            "is_latest": True,
            "parent_id": getattr(chunk, "parent_id", None),
            "parent_text": getattr(chunk, "parent_text", ""),
            "section_title": getattr(chunk, "section_title", None),
            "structure_type": getattr(chunk, "structure_type", "text"),
            "context": getattr(chunk, "context", ""),
            # RBAC fields (Step 5 filters on these BEFORE any search runs)
            **rbac.as_payload(),
        }
        if chunk.sheet_name is not None:
            payload["sheet_name"] = chunk.sheet_name
        cell_range = getattr(chunk, "cell_range", None)
        if cell_range is not None:
            payload["cell_range"] = cell_range
        if chunk.coordinates is not None:
            payload["coordinates"] = chunk.coordinates
        word_coordinates = getattr(chunk, "word_coordinates", None)
        if word_coordinates is not None:
            payload["word_coordinates"] = word_coordinates
        if index_pending:
            payload["index_pending"] = True
        point_id = chunk.chunk_id
        if index_version:
            point_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{index_version}/{point_id}"))
        points.append(PointStruct(id=point_id, vector=vector, payload=payload))

    client = get_write_client()
    if progress_callback:
        progress_callback("Writing chunks to the searchable index")
    attempted_batches = []
    try:
        for start in range(0, len(points), UPSERT_BATCH_SIZE):
            batch = points[start : start + UPSERT_BATCH_SIZE]
            attempted_batches.append(batch)
            _retry_qdrant("upsert", client.upsert, collection_name=COLLECTION_NAME, points=batch)
    except Exception:
        for batch in attempted_batches:
            try:
                # A timed-out request may already have written its points.
                client.delete(
                    collection_name=COLLECTION_NAME,
                    points_selector=[point.id for point in batch],
                )
            except Exception:
                logger.exception("Could not remove a failed upsert batch from Qdrant")
        raise

    if not index_pending:
        refresh_latest(points[0].payload)
    return len(points)
