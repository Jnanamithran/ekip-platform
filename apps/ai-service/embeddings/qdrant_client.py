"""
Qdrant connection and collection management.
Each timeout uses a reusable client so reads and writes can run concurrently
without changing each other's timeout.

Payload indexes are created explicitly on every RBAC field. Without these,
Qdrant still supports filtering, but falls back to a full scan under the
hood as data grows — indexes make RBAC filtering fast at scale, which
matters since RBAC filtering runs on EVERY query, not just some.
"""

import os
from threading import Lock
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, VectorParams, PayloadSchemaType, SparseVectorParams, Modifier

from .embedder import VECTOR_SIZE

QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333")
COLLECTION_NAME = "ekip_documents_hybrid"
QDRANT_TIMEOUT = float(os.getenv("QDRANT_TIMEOUT", "5.0"))
QDRANT_WRITE_TIMEOUT = float(os.getenv("QDRANT_WRITE_TIMEOUT", "60"))
QDRANT_MAX_RETRIES = int(os.getenv("QDRANT_MAX_RETRIES", "2"))
RBAC_PAYLOAD_INDEXES = {
    "version_num": PayloadSchemaType.INTEGER,
    "doc_family_id": PayloadSchemaType.KEYWORD,
    "is_latest": PayloadSchemaType.BOOL,
    "chunk_index": PayloadSchemaType.INTEGER,
    "index_version": PayloadSchemaType.KEYWORD,
    "org_id": PayloadSchemaType.KEYWORD,
    "workspace_id": PayloadSchemaType.KEYWORD,
    "department_id": PayloadSchemaType.KEYWORD,
    "allowed_role_ids": PayloadSchemaType.KEYWORD,
    "document_id": PayloadSchemaType.KEYWORD,
}

_client: QdrantClient | None = None
_write_client: QdrantClient | None = None


def get_client() -> QdrantClient:
    global _client
    if _client is None:
        _client = QdrantClient(url=QDRANT_URL, timeout=QDRANT_TIMEOUT)
    return _client


def get_write_client() -> QdrantClient:
    global _write_client
    if _write_client is None:
        _write_client = QdrantClient(url=QDRANT_URL, timeout=QDRANT_WRITE_TIMEOUT)
    return _write_client


def _retry_qdrant(operation: str, fn, *args, **kwargs):
    """Run a Qdrant client method with bounded retry on transient failures.

    Qdrant operations run on every search (Step 5/6) and ingest (Step 3).
    A single connection blip should not 502 the request when the cluster
    is healthy on retry — this keeps the UX resilient under load.
    """
    last_exc: Exception | None = None
    attempts = QDRANT_MAX_RETRIES + 1
    for attempt in range(1, attempts + 1):
        try:
            return fn(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001 — transient network/HTTP errors
            last_exc = exc
            if attempt < attempts:
                import time
                time.sleep(0.2 * attempt)
                continue
            raise
    raise last_exc  # pragma: no cover — loop always raises or returns


_collection_lock = Lock()


def ensure_collection() -> None:
    with _collection_lock:
        _ensure_collection()


def _ensure_collection() -> None:
    """
    Creates the collection + RBAC payload indexes if they don't exist yet.
    Safe to call on every service startup — no-op if already set up.
    """
    existing = [c.name for c in get_client().get_collections().collections]

    if COLLECTION_NAME not in existing:
        client = get_write_client()
        client.create_collection(
            collection_name=COLLECTION_NAME,
            vectors_config={"dense": VectorParams(size=VECTOR_SIZE, distance=Distance.COSINE)},
            sparse_vectors_config={"sparse": SparseVectorParams(modifier=Modifier.IDF)},
        )

    collection = get_client().get_collection(COLLECTION_NAME)
    vectors = collection.config.params.vectors
    dense = vectors.get("dense") if isinstance(vectors, dict) else None
    if dense is None or dense.size != VECTOR_SIZE:
        size = dense.size if dense is not None else "unavailable"
        raise ValueError(
            f"Qdrant collection {COLLECTION_NAME} has dense vector size {size}; "
            f"expected {VECTOR_SIZE}. Re-index documents into a compatible collection."
        )

    client = get_write_client()
    existing_payload_indexes = set(collection.payload_schema)
    # Repair existing collections too; installations created before these
    # indexes existed must not keep scanning tenant and role filters.
    for field, schema_type in RBAC_PAYLOAD_INDEXES.items():
        if field not in existing_payload_indexes:
            client.create_payload_index(
                collection_name=COLLECTION_NAME,
                field_name=field,
                field_schema=schema_type,
            )
