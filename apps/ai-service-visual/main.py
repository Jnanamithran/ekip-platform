"""
EKIP Visual AI Service — Phase 2
FastAPI microservice for ColPali visual document embedding and retrieval.
Runs on port 8001 (separate from the text AI service on port 8000).

Endpoints:
  POST /visual/ingest   — render + embed selected pages of a PDF
  POST /visual/search   — search visual collection with RBAC filter
  POST /visual/ask      — ColPali retrieve + Qwen2-VL answer (visual QA)
  DELETE /visual/document/{document_id} — remove all pages for a document
  GET  /health          — liveness check
"""

import os
import asyncio
import httpx
import logging
import re

# Auto-load apps/ai-service-visual/.env if present (uvicorn does not load .env by itself).
_env_file = os.path.join(os.path.dirname(__file__), ".env")
if os.path.exists(_env_file):
    with open(_env_file, encoding="utf-8") as _f:
        for _line in _f:
            _line = _line.strip()
            if not _line or _line.startswith("#") or "=" not in _line:
                continue
            _key, _sep, _val = _line.partition("=")
            _key = _key.strip()
            _val = _val.strip()
            if _key and _key not in os.environ:
                os.environ[_key] = _val

import secrets
import tempfile
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field, ValidationError
from qdrant_client.models import Filter

from visual.colpali_embedder import (
    embed_and_upsert_visual,
    index_visual_pages,
    embed_image,
    search_visual,
    delete_visual_document,
    unload_colpali,
)
from visual.qwen_generator import QWEN_MODEL, VisualPageUsed, answer_from_images, unload_qwen
from PIL import Image

app = FastAPI(title="EKIP Visual AI Service", version="0.1.0")
logger = logging.getLogger(__name__)
AI_SERVICE_API_KEY = os.getenv("AI_SERVICE_API_KEY", "")
BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:5000").rstrip("/")
_visual_model_lock = asyncio.Lock()
_visual_ingest_lock = asyncio.Lock()
_DOCUMENT_VERSION = re.compile(r"\b(?:version|v)\s*\.?\s*(\d+(?:\.\d+)*)\b", re.I)


def _version_key(value: str) -> tuple[int, ...]:
    parts = [int(part) for part in value.split('.')]
    while len(parts) > 1 and parts[-1] == 0:
        parts.pop()
    return tuple(parts)


async def require_ai_service_key(x_ekip_service_key: str | None = Header(default=None)):
    if len(AI_SERVICE_API_KEY) < 32:
        raise HTTPException(status_code=503, detail="Visual service authentication is not configured")
    if not x_ekip_service_key or not secrets.compare_digest(
        x_ekip_service_key,
        AI_SERVICE_API_KEY,
    ):
        raise HTTPException(status_code=401, detail="Invalid service credentials")


# ── Request / Response schemas ────────────────────────────────────────────────

class RBACInfo(BaseModel):
    org_id:        str
    workspace_id:  str
    department_id: str
    allowed_role_ids: list[str]
    uploaded_by:   str


class IndexScope(BaseModel):
    exclude: list[Filter]
    revisions: dict[str, int]
    supersession: dict[str, str] = Field(default_factory=dict)


class VisualSearchRequest(BaseModel):
    query:       str
    org_id:      str
    workspace_id: str
    department_id: str
    department_ids: list[str] = []
    role_id:     str
    is_owner:    bool = False
    top_k:       int = 4
    index_scope: IndexScope | None = None


class VisualSearchResult(BaseModel):
    document_id: str
    filename:    str
    page_num:    int
    image_path:  str
    score:       float


class VisualSearchResponse(BaseModel):
    results: list[VisualSearchResult]
    query:   str


class IngestResponse(BaseModel):
    message:     str
    document_id: str
    filename:    str
    pages_upserted: int
    indexed_pages: list[int] = Field(default_factory=list)
    failed_pages: list[dict] = Field(default_factory=list)
    pipeline:    str = "visual"


class VisualQARequest(BaseModel):
    question:     str
    version_hint: str | None = None
    org_id:       str
    workspace_id: str
    department_id: str
    department_ids: list[str] = []
    role_id:      str
    is_owner:     bool = False
    top_k:        int = 4
    token:        str
    index_scope:  IndexScope | None = None


class VisualCitation(BaseModel):
    filename:   str
    page_num:   int
    text:       str
    type:       str = "visual"
    document_id: str


class VisualQAResponse(BaseModel):
    answer:   str
    pages_used: list[VisualPageUsed] = Field(default_factory=list)
    citations: list[VisualCitation]
    model:    str
    pipeline: str = "visual"
    context_document_versions: dict[str, int] = Field(default_factory=dict)
    conflict: bool = False


async def authorize_document_context(token: str, document_ids: list[str]) -> dict[str, int]:
    if not document_ids:
        return {}
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                f"{BACKEND_URL}/ai/authorize-context",
                json={"document_ids": document_ids},
                headers={
                    "Authorization": f"Bearer {token}",
                    **({"x-ekip-service-key": AI_SERVICE_API_KEY} if token.startswith("ekip_key_") else {}),
                },
            )
            response.raise_for_status()
        payload = response.json()
        documents = payload.get("documents") if isinstance(payload, dict) else None
        if not isinstance(documents, dict) or not documents.keys() <= set(document_ids) or any(
            not isinstance(version, int) or isinstance(version, bool) or version < 1 for version in documents.values()
        ):
            raise ValueError("Backend returned invalid document authorization metadata")
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(503, "Document authorization is unavailable") from error
    return documents


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {
        "status":  "ok",
        "service": "ekip-visual-ai",
        "version": "0.1.0",
    }


@app.post("/visual/ingest", response_model=IngestResponse)
async def ingest(
    _service_key: None = Depends(require_ai_service_key),
    rbac:        str        = Form(...),   # JSON-encoded RBACInfo
    document_id: str        = Form(...),
    file:        UploadFile = File(...),
    index_version: uuid.UUID | None = Form(None),
    staged: bool = Form(False),
    page_nums: str | None = Form(None),
):
    """
    Receive a PDF, render selected pages as images,
    embed with ColPali, and upsert into Qdrant with RBAC metadata.

    Called by the main AI service for PDF pages routed to visual indexing.
    """
    # Validate inputs
    try:
        rbac_info   = RBACInfo.model_validate_json(rbac)
        document_id = str(uuid.UUID(document_id))
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid visual ingestion metadata") from exc
    if staged and not index_version:
        raise HTTPException(status_code=422, detail="Staged ingestion requires an index version")
    requested_pages = None
    if page_nums is not None:
        try:
            requested_pages = [int(value) for value in page_nums.split(",") if value.strip()]
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Invalid visual page numbers") from exc
        if not requested_pages or any(number < 1 for number in requested_pages):
            raise HTTPException(status_code=422, detail="Invalid visual page numbers")
        if len(set(requested_pages)) != len(requested_pages):
            raise HTTPException(status_code=422, detail="Duplicate visual page numbers")

    filename = os.path.basename((file.filename or "upload").replace("\\", "/"))

    # Write uploaded file to a temp location
    suffix   = Path(filename).suffix
    tmp_path = Path(tempfile.gettempdir()) / f"{uuid.uuid4()}{suffix}"
    try:
        await asyncio.to_thread(tmp_path.write_bytes, await file.read())

        rbac_dict = {
            "org_id":        rbac_info.org_id,
            "workspace_id":  rbac_info.workspace_id,
            "department_id": rbac_info.department_id,
            "allowed_role_ids": rbac_info.allowed_role_ids,
            "uploaded_by":   rbac_info.uploaded_by,
        }

        loop = asyncio.get_running_loop()

        async def embed_page(image):
            async with _visual_model_lock:
                return await asyncio.to_thread(embed_image, image)

        def index_pdf():
            # Keep PDF operations off the event loop and yield the model between pages.
            import pymupdf
            max_pages = int(os.getenv("MAX_PDF_PAGES", "500"))
            with pymupdf.open(str(tmp_path)) as doc:
                total_pages = len(doc)
            if not total_pages:
                raise HTTPException(status_code=422, detail="PDF has zero pages — nothing to embed.")
            if total_pages > max_pages:
                raise HTTPException(
                    status_code=413,
                    detail=f"PDF has {total_pages} pages, exceeding the {max_pages} page limit (MAX_PDF_PAGES).",
                )
            if requested_pages is not None:
                return index_visual_pages(
                    pdf_path=str(tmp_path),
                    document_id=document_id,
                    filename=filename,
                    rbac=rbac_dict,
                    page_numbers=requested_pages,
                    encode_page=lambda image: asyncio.run_coroutine_threadsafe(embed_page(image), loop).result(),
                    **({"index_version": str(index_version)} if index_version else {}),
                    **({"index_pending": True} if staged else {}),
                )
            return embed_and_upsert_visual(
                pdf_path=str(tmp_path),
                document_id=document_id,
                filename=filename,
                rbac=rbac_dict,
                total_pages=total_pages,
                encode_page=lambda image: asyncio.run_coroutine_threadsafe(embed_page(image), loop).result(),
                **({"index_version": str(index_version)} if index_version else {}),
                **({"index_pending": True} if staged else {}),
            )

        async with _visual_ingest_lock:
            pages_upserted = await asyncio.to_thread(index_pdf)

        if isinstance(pages_upserted, dict):
            indexed_pages = pages_upserted["indexed_pages"]
            failed_pages = pages_upserted["failed_pages"]
            pages_upserted_count = len(indexed_pages)
        else:
            indexed_pages = []
            failed_pages = []
            pages_upserted_count = pages_upserted
        return IngestResponse(
            message        = "Visual document processed successfully",
            document_id    = document_id,
            filename       = filename,
            pages_upserted = pages_upserted_count,
            indexed_pages = indexed_pages,
            failed_pages = failed_pages,
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Visual ingestion failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Visual indexing failed") from exc
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


@app.post("/visual/search", response_model=VisualSearchResponse)
async def search(
    req: VisualSearchRequest,
    _service_key: None = Depends(require_ai_service_key),
):
    """
    Search the visual Qdrant collection.
    RBAC filter applied BEFORE vector search — same rule as the text pipeline.
    """
    try:
        rbac = {
            "org_id":        req.org_id,
            "workspace_id":  req.workspace_id,
            "department_id": req.department_id,
            "department_ids": req.department_ids or [req.department_id],
            "role_id":       req.role_id,
            "is_owner":      req.is_owner,
            **({
                "index_exclusions": req.index_scope.exclude,
                "authorized_document_ids": list(req.index_scope.revisions),
            } if req.index_scope else {}),
        }

        async with _visual_model_lock:
            raw_results = await asyncio.to_thread(
                search_visual,
                query  = req.query,
                rbac   = rbac,
                top_k  = req.top_k,
            )

        results = [
            VisualSearchResult(
                document_id = r["document_id"],
                filename    = r["filename"],
                page_num    = r["page_num"],
                image_path  = r["image_path"],
                score       = r["score"],
            )
            for r in raw_results
        ]

        return VisualSearchResponse(results=results, query=req.query)

    except Exception as exc:
        logger.error("Visual search failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Visual search failed") from exc


@app.post("/visual/ask", response_model=VisualQAResponse)
async def ask_visual(
    req: VisualQARequest,
    _service_key: None = Depends(require_ai_service_key),
):
    """
    Full visual QA pipeline:
      1. ColPali retrieval with RBAC filter (before retrieval — always)
      2. Load page images from disk
      3. Qwen2-VL generates grounded answer from page images
    """
    try:
        rbac = {
            "org_id":        req.org_id,
            "workspace_id":  req.workspace_id,
            "department_id": req.department_id,
            "department_ids": req.department_ids or [req.department_id],
            "role_id":       req.role_id,
            "is_owner":      req.is_owner,
            **({
                "index_exclusions": req.index_scope.exclude,
                "authorized_document_ids": list(req.index_scope.revisions),
            } if req.index_scope else {}),
        }

        async with _visual_model_lock:
            try:
                # Step 1: ColPali retrieval — RBAC applied BEFORE retrieval
                print("[visual] ColPali start")
                top_pages = await asyncio.to_thread(
                    search_visual,
                    query  = req.question,
                    rbac   = rbac,
                    top_k  = max(req.top_k, 24) if req.version_hint else req.top_k,
                )
                print(f"[visual] ColPali returned {len(top_pages)} pages")
                requested_version_match = (
                    _DOCUMENT_VERSION.search(req.version_hint) if req.version_hint else None
                )
                requested_version = (
                    _version_key(requested_version_match.group(1))
                    if requested_version_match else None
                )
                if requested_version is not None:
                    top_pages = [
                        page for page in top_pages
                        if (match := _DOCUMENT_VERSION.search(page.get("filename", "")))
                        and _version_key(match.group(1)) == requested_version
                    ]
                initial_versions = await authorize_document_context(
                    req.token,
                    sorted({page["document_id"] for page in top_pages if page.get("document_id")}),
                )
                if req.index_scope:
                    initial_versions = {
                        doc_id: revision for doc_id, revision in initial_versions.items()
                        if req.index_scope.revisions.get(doc_id) == revision
                    }
                supersession = {
                    new: old for new, old in req.index_scope.supersession.items()
                    if new in initial_versions and old in initial_versions
                } if req.index_scope and requested_version is None else {}
                replaced = set(supersession.values())
                top_pages = [
                    page for page in top_pages
                    if page.get("document_id") in initial_versions and page.get("document_id") not in replaced
                ]

                if not top_pages:
                    print("[visual] No accessible visual pages; skipping Qwen2-VL")
                    return VisualQAResponse(
                        answer   = "No relevant visual content found in your accessible documents.",
                        citations = [],
                        model    = QWEN_MODEL,
                    )

                # Step 2: Load page images from disk
                images = []
                filenames = []
                page_nums = []
                document_ids = []
                for page in top_pages:
                    try:
                        img = Image.open(page["image_path"])
                        images.append(img)
                        filenames.append(page["filename"])
                        page_nums.append(page["page_num"])
                        document_ids.append(page["document_id"])
                    except Exception:
                        continue

                if not images:
                    print("[visual] Retrieved pages had no loadable images; skipping Qwen2-VL")
                    return VisualQAResponse(
                        answer   = "Found matching pages but could not load their images.",
                        citations = [],
                        model    = QWEN_MODEL,
                    )

                # Release the retrieval model before the final access check so
                # generation can start as soon as permissions are confirmed.
                unload_colpali()
                latest_versions = await authorize_document_context(
                    req.token,
                    sorted(set(document_ids) | supersession.keys()),
                )
                if any(initial_versions[doc_id] != latest_versions.get(doc_id) for doc_id in supersession):
                    raise HTTPException(409, "Document supersession changed. Run the query again.")
                authorized_indexes = [
                    index for index, document_id in enumerate(document_ids)
                    if document_id in latest_versions
                    and initial_versions.get(document_id) == latest_versions[document_id]
                ]
                images = [images[index] for index in authorized_indexes]
                filenames = [filenames[index] for index in authorized_indexes]
                page_nums = [page_nums[index] for index in authorized_indexes]
                document_ids = [document_ids[index] for index in authorized_indexes]
                if not images:
                    return VisualQAResponse(
                        answer="No relevant visual content found in your accessible documents.",
                        citations=[],
                        model=QWEN_MODEL,
                    )
                context_versions = {
                    document_id: latest_versions[document_id]
                    for document_id in set(document_ids) | supersession.keys()
                }

                try:
                    print("[visual] Qwen2-VL loading")
                    result = await asyncio.to_thread(
                        answer_from_images,
                        question    = req.question,
                        page_images = images,
                        filenames   = filenames,
                        page_nums   = page_nums,
                        document_ids = document_ids,
                    )
                    print("[visual] Qwen2-VL done")
                finally:
                    unload_qwen()

                return VisualQAResponse(
                    answer    = result["answer"],
                    pages_used = result["pages_used"],
                    citations = [
                        VisualCitation(
                            filename    = c["filename"],
                            page_num    = c["page_num"],
                            text        = c["text"],
                            type        = c.get("type", "visual"),
                            document_id = c.get("document_id", "unknown"),
                        )
                        for c in result["citations"]
                    ],
                    model   = result["model"],
                    conflict = result.get("conflict", False),
                    context_document_versions=context_versions,
                )
            finally:
                unload_colpali()

    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Visual answering failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Visual answering failed") from exc


@app.delete("/visual/document/{document_id}")
def delete_document(
    document_id: str,
    _service_key: None = Depends(require_ai_service_key),
):
    """
    Remove all visual pages for a document from Qdrant.
    Called when the backend deletes a document.
    """
    try:
        deleted = delete_visual_document(document_id)
        return {
            "message":     "Visual document deleted",
            "document_id": document_id,
            "deleted":     deleted,
        }
    except Exception as exc:
        logger.error("Visual deletion failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Visual deletion failed") from exc
