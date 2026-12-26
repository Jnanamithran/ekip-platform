"""
ColPali visual document embedder — Phase 2 visual pipeline.

Embeds PDF pages as image-token vectors in Qdrant.
Used for scanned PDFs and image-heavy documents where text extraction
produces zero or near-zero content (is_scanned_or_empty = True).

How it works:
- Each PDF page is rendered as a PIL image (150 DPI)
- ColPali embeds each image and text query as a sequence of 128-dim vectors
- Vectors are stored in Qdrant with the same RBAC metadata as
  the text pipeline — RBAC enforced BEFORE retrieval, same rule
- Qdrant MaxSim adds the best page-token match for each query token

VRAM usage on RTX 3050 6GB:
  ColPali v1.2 (bfloat16): ~4.5GB
  Leave Ollama OFF when running this service to avoid OOM.
"""

from __future__ import annotations

import os
import uuid
import gc
import torch
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import TYPE_CHECKING
from PIL import Image
import pymupdf  # PyMuPDF

from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance, HnswConfigDiff, MultiVectorComparator, MultiVectorConfig,
    VectorParams, PointStruct, ScoredPoint,
    Filter, FieldCondition, MatchValue, MatchAny, PayloadSchemaType,
)
from qdrant_client.http.exceptions import UnexpectedResponse
from visual.runtime import visual_device_config

if TYPE_CHECKING:
    from colpali_engine.models import ColPali, ColPaliProcessor

# ── Config ────────────────────────────────────────────────────────────────────
LEGACY_VISUAL_COLLECTION = "ekip_visual_documents"
VISUAL_COLLECTION = "ekip_visual_documents_maxsim"
COLPALI_MODEL     = os.getenv("COLPALI_MODEL", "vidore/colpali-v1.2")
VECTOR_SIZE       = 128
QDRANT_URL        = os.getenv("QDRANT_URL", "http://localhost:6333")
RENDER_DPI        = int(os.getenv("RENDER_DPI", "150"))
UPSERT_BATCH_SIZE = 8  # Keep page multivectors within Qdrant's REST request limit.
try:
    VISUAL_MIN_SCORE = float(os.getenv("VISUAL_MIN_SCORE", "0.5"))
    if not -1 <= VISUAL_MIN_SCORE <= 1:
        raise ValueError
except ValueError as exc:
    raise ValueError("VISUAL_MIN_SCORE must be a similarity score between -1 and 1") from exc

# Image storage — saved to disk so the backend can stream previews
VISUAL_STORAGE = Path(os.getenv("VISUAL_STORAGE", "uploads/visual"))
VISUAL_STORAGE.mkdir(parents=True, exist_ok=True)

# ── Singletons ────────────────────────────────────────────────────────────────
_model:     ColPali | None          = None
_processor: ColPaliProcessor | None = None
_client:    QdrantClient | None     = None


def get_colpali() -> tuple[ColPali, ColPaliProcessor]:
    global _model, _processor
    if _model is None:
        from colpali_engine.models import ColPali, ColPaliProcessor

        device, dtype = visual_device_config(torch)
        print(f"[colpali] Loading {COLPALI_MODEL} on {device} ({dtype})")
        _model = ColPali.from_pretrained(
            COLPALI_MODEL,
            torch_dtype=dtype,
            device_map=device,
        ).eval()
        _processor = ColPaliProcessor.from_pretrained(COLPALI_MODEL)
        print("[colpali] Model ready.")
    return _model, _processor


def unload_colpali() -> None:
    """Release ColPali and its GPU memory before loading the vision generator."""
    if os.getenv("VISUAL_KEEP_LOADED", "").strip().lower() in ("1", "true", "yes"):
        return
    global _model, _processor
    _model = None
    _processor = None
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def get_qdrant() -> QdrantClient:
    global _client
    if _client is None:
        _client = QdrantClient(url=QDRANT_URL)
    return _client


# ── Qdrant collection setup ───────────────────────────────────────────────────

def ensure_visual_collection() -> None:
    client = get_qdrant()
    if not client.collection_exists(VISUAL_COLLECTION):
        try:
            client.create_collection(
                collection_name=VISUAL_COLLECTION,
                vectors_config=VectorParams(
                    size=VECTOR_SIZE,
                    distance=Distance.COSINE,
                    multivector_config=MultiVectorConfig(
                        comparator=MultiVectorComparator.MAX_SIM,
                    ),
                    hnsw_config=HnswConfigDiff(m=0),
                    on_disk=True,
                ),
            )
        except UnexpectedResponse as exc:
            if exc.status_code != 409:
                raise
    payload_schema = client.get_collection(VISUAL_COLLECTION).payload_schema
    for field in ("org_id", "workspace_id", "department_id", "allowed_role_ids", "document_id"):
        if field not in payload_schema:
            client.create_payload_index(
                collection_name=VISUAL_COLLECTION,
                field_name=field,
                field_schema=PayloadSchemaType.KEYWORD,
            )


# ── Core embedding helpers ────────────────────────────────────────────────────

def _render_document_page(doc: pymupdf.Document, page_num: int) -> Image.Image:
    page = doc[page_num - 1]
    max_pixels = int(os.getenv("MAX_PDF_RENDER_PIXELS", "25000000"))
    scale = RENDER_DPI / 72.0
    width = int(page.rect.width * scale) + 1
    height = int(page.rect.height * scale) + 1
    if width * height > max_pixels:
        raise ValueError(
            f"PDF page renders to {width}x{height} ({width * height:,} pixels), "
            f"exceeding the {max_pixels:,} pixel limit (MAX_PDF_RENDER_PIXELS)."
        )
    pix = page.get_pixmap(dpi=RENDER_DPI)
    return Image.frombytes("RGB", [pix.width, pix.height], pix.samples)


def _embed_tokens(model: ColPali, inputs: Mapping[str, torch.Tensor]) -> torch.Tensor:
    inputs = {k: v.to(model.device) for k, v in inputs.items()}
    with torch.inference_mode():
        embeddings = model(**inputs)[0]
        return embeddings[inputs["attention_mask"][0].bool()].cpu()


def embed_image(image: Image.Image) -> torch.Tensor:
    """Return the active ColPali vectors for one page image."""
    model, processor = get_colpali()
    return _embed_tokens(model, processor.process_images([image]))


def embed_query(query: str) -> torch.Tensor:
    """Return the active ColPali vectors for one text query."""
    model, processor = get_colpali()
    return _embed_tokens(model, processor.process_queries([query]))


# ── Public API ────────────────────────────────────────────────────────────────

def embed_and_upsert_visual(
    pdf_path:    str,
    document_id: str,
    filename:    str,
    rbac:        dict,   # keys: org_id, workspace_id, department_id, allowed_role_ids, uploaded_by
    total_pages: int,
    index_version: str | None = None,
    index_pending: bool = False,
    encode_page: Callable[[Image.Image], torch.Tensor] | None = None,
) -> int:
    """
    Render all pages of a scanned PDF, embed with ColPali, and upsert
    into Qdrant with RBAC metadata attached at write time.

    Returns the number of pages successfully upserted.
    """
    ensure_visual_collection()
    client = get_qdrant()
    batch = []
    attempted_ids = []
    encode_page = encode_page or embed_image
    image_prefix = f"{document_id}_{index_version}" if index_version else document_id

    try:
        with pymupdf.open(pdf_path) as doc:
            for page_num in range(1, total_pages + 1):
                print(f"[colpali] Embedding page {page_num}/{total_pages} …")
                image = _render_document_page(doc, page_num)

                image_path = str(VISUAL_STORAGE / f"{image_prefix}_page{page_num}.jpg")
                image.save(image_path, "JPEG", quality=85)

                batch.append(PointStruct(
                    id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"{VISUAL_COLLECTION}/{image_prefix}/{page_num}")),
                    vector=encode_page(image).float().tolist(),
                    payload={
                        "document_id": document_id,
                        "index_version": index_version or document_id,
                        **({"index_pending": True} if index_pending else {}),
                        "filename": filename,
                        "page_num": page_num,
                        "image_path": image_path,
                        "pipeline": "visual",
                        "org_id": rbac["org_id"],
                        "workspace_id": rbac["workspace_id"],
                        "department_id": rbac["department_id"],
                        "allowed_role_ids": rbac["allowed_role_ids"],
                        "uploaded_by": rbac["uploaded_by"],
                    },
                ))
                if len(batch) == UPSERT_BATCH_SIZE or page_num == total_pages:
                    attempted_ids.extend(point.id for point in batch)
                    client.upsert(collection_name=VISUAL_COLLECTION, points=batch)
                    batch.clear()
    except Exception:
        if attempted_ids:
            client.delete(collection_name=VISUAL_COLLECTION, points_selector=attempted_ids)
        raise

    print(f"[colpali] Upserted {total_pages} pages for document {document_id}.")
    return total_pages


def index_visual_pages(
    pdf_path: str,
    document_id: str,
    filename: str,
    rbac: dict,
    page_numbers: list[int],
    index_version: str | None = None,
    index_pending: bool = False,
    encode_page: Callable[[Image.Image], torch.Tensor] | None = None,
) -> dict[str, list]:
    """Index selected PDF pages independently and report page-level failures."""
    ensure_visual_collection()
    client = get_qdrant()
    encode_page = encode_page or embed_image
    image_prefix = f"{document_id}_{index_version}" if index_version else document_id
    indexed_pages = []
    failed_pages = []

    with pymupdf.open(pdf_path) as doc:
        for page_num in page_numbers:
            image_path = VISUAL_STORAGE / f"{image_prefix}_page{page_num}.jpg"
            point_id = str(uuid.uuid5(
                uuid.NAMESPACE_URL,
                f"{VISUAL_COLLECTION}/{image_prefix}/{page_num}",
            ))
            try:
                image = _render_document_page(doc, page_num)
                VISUAL_STORAGE.mkdir(parents=True, exist_ok=True)
                image.save(image_path, "JPEG", quality=85)
                point = PointStruct(
                    id=point_id,
                    vector=encode_page(image).float().tolist(),
                    payload={
                        "document_id": document_id,
                        "index_version": index_version or document_id,
                        **({"index_pending": True} if index_pending else {}),
                        "filename": filename,
                        "page_num": page_num,
                        "image_path": str(image_path),
                        "pipeline": "visual",
                        "org_id": rbac["org_id"],
                        "workspace_id": rbac["workspace_id"],
                        "department_id": rbac["department_id"],
                        "allowed_role_ids": rbac["allowed_role_ids"],
                        "uploaded_by": rbac["uploaded_by"],
                    },
                )
                client.upsert(collection_name=VISUAL_COLLECTION, points=[point])
                indexed_pages.append(page_num)
            except Exception as exc:
                try:
                    client.delete(collection_name=VISUAL_COLLECTION, points_selector=[point_id])
                except Exception:
                    pass
                if image_path.exists():
                    try:
                        image_path.unlink()
                    except OSError:
                        pass
                failed_pages.append({"page_num": page_num, "reason": type(exc).__name__})

    return {"indexed_pages": indexed_pages, "failed_pages": failed_pages}


def search_visual(
    query:   str,
    rbac:    dict,   # keys: org_id, workspace_id, department_id, role_id, is_owner
    top_k:   int = 4,
) -> list[dict]:
    """
    Search the visual collection.
    RBAC filter is applied BEFORE the vector search — same rule as the
    text pipeline: unauthorized pages never leave Qdrant.

    Returns up to top_k visually similar pages that meet VISUAL_MIN_SCORE.
    """
    conditions = [
        FieldCondition(key="org_id", match=MatchValue(value=rbac["org_id"])),
        FieldCondition(key="workspace_id", match=MatchValue(value=rbac["workspace_id"])),
    ]
    authorized_ids = rbac.get("authorized_document_ids")
    if authorized_ids is not None:
        conditions.append(FieldCondition(key="document_id", match=MatchAny(any=authorized_ids)))
    elif not rbac["is_owner"]:
        department_ids = rbac.get("department_ids") or [rbac["department_id"]]
        if not department_ids:
            return []
        conditions.extend([
            FieldCondition(
                key="allowed_role_ids",
                match=MatchValue(value=rbac["role_id"]),
            ),
            FieldCondition(
                key="department_id",
                match=MatchAny(any=department_ids),
            ),
        ])
    rbac_filter = Filter(
        must=conditions,
        must_not=[
            FieldCondition(key="index_pending", match=MatchValue(value=True)),
            *rbac.get("index_exclusions", []),
        ],
    )

    client = get_qdrant()
    has_maxsim = client.collection_exists(VISUAL_COLLECTION)
    if not has_maxsim and not client.collection_exists(LEGACY_VISUAL_COLLECTION):
        return []

    query_tokens = embed_query(query)
    results = []
    if has_maxsim:
        hits = client.query_points(
            collection_name=VISUAL_COLLECTION,
            query=query_tokens.float().tolist(),
            query_filter=rbac_filter,
            limit=top_k,
            with_payload=True,
        ).points
        # Qdrant sums token matches. Average them to keep the score independent
        # of query length while preserving MaxSim rank within each query.
        for hit in hits:
            score = hit.score / len(query_tokens)
            if score >= VISUAL_MIN_SCORE:
                results.append(_visual_hit(hit, score))

    if len(results) < top_k and (
        not has_maxsim or client.collection_exists(LEGACY_VISUAL_COLLECTION)
    ):
        hits = client.query_points(
            collection_name=LEGACY_VISUAL_COLLECTION,
            query=query_tokens.mean(dim=0).float().tolist(),
            query_filter=rbac_filter,
            limit=top_k,
            with_payload=True,
        ).points
        # Use the legacy ranking only for remaining slots during re-indexing.
        seen = {(page["document_id"], page["page_num"]) for page in results}
        for hit in hits:
            page = _visual_hit(hit, hit.score)
            key = (page["document_id"], page["page_num"])
            if hit.score >= VISUAL_MIN_SCORE and key not in seen:
                results.append(page)
                seen.add(key)
                if len(results) == top_k:
                    break
    return results


def _visual_hit(hit: ScoredPoint, score: float) -> dict:
    return {
        "document_id": hit.payload.get("document_id"),
        "filename": hit.payload.get("filename"),
        "page_num": hit.payload.get("page_num"),
        "image_path": hit.payload.get("image_path"),
        "score": score,
    }


def delete_visual_document(document_id: str) -> int:
    """
    Delete all visual pages for a document from Qdrant.
    Called when the backend deletes a document.
    Returns number of points deleted.
    """
    client = get_qdrant()
    document_filter = Filter(must=[
        FieldCondition(key="document_id", match=MatchValue(value=document_id)),
    ])
    deleted = 0
    for collection in (VISUAL_COLLECTION, LEGACY_VISUAL_COLLECTION):
        if client.collection_exists(collection):
            deleted += client.count(collection, count_filter=document_filter, exact=True).count
            client.delete(collection, points_selector=document_filter)
    return deleted
