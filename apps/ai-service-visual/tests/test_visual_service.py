import asyncio
import json
from itertools import product
from pathlib import Path
from threading import Event
from unittest.mock import Mock
from uuid import uuid4

import pymupdf
import pytest
import torch
import httpx
from fastapi.testclient import TestClient
from PIL import Image
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PointStruct, VectorParams

import main as visual_service
from visual import colpali_embedder, qwen_generator


SERVICE_KEY = "visual-service-test-key-that-is-long-enough"
AUTH_HEADERS = {"x-ekip-service-key": SERVICE_KEY}
SEARCH_REQUEST = {
    "query": "annual revenue",
    "org_id": "org-1",
    "workspace_id": "workspace-1",
    "department_id": "department-1",
    "role_id": "role-1",
    "token": "test-user-token",
}
RBAC_INFO = {
    "org_id": "org-1",
    "workspace_id": "workspace-1",
    "department_id": "department-1",
    "allowed_role_ids": ["role-1"],
    "uploaded_by": "user-1",
}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(visual_service, "AI_SERVICE_API_KEY", SERVICE_KEY)

    async def authorize_document_context(_token, document_ids):
        return {document_id: 1 for document_id in document_ids}

    monkeypatch.setattr(visual_service, "authorize_document_context", authorize_document_context)
    return TestClient(visual_service.app)


@pytest.mark.parametrize(
    ("method", "path", "kwargs"),
    [
        ("post", "/visual/search", {"json": SEARCH_REQUEST}),
        ("post", "/visual/ask", {"json": {**SEARCH_REQUEST, "question": "What is revenue?"}}),
        (
            "post",
            "/visual/ingest",
            {
                "data": {
                    "rbac": json.dumps(RBAC_INFO),
                    "document_id": str(uuid4()),
                },
                "files": {"file": ("scan.pdf", b"pdf", "application/pdf")},
            },
        ),
        ("delete", f"/visual/document/{uuid4()}", {}),
    ],
)
def test_visual_endpoints_require_service_key(client, method, path, kwargs):
    response = getattr(client, method)(path, **kwargs)

    assert response.status_code == 401


def test_authentication_is_unavailable_when_service_key_is_not_configured(
    client, monkeypatch
):
    monkeypatch.setattr(visual_service, "AI_SERVICE_API_KEY", "")

    response = client.post("/visual/search", json=SEARCH_REQUEST, headers=AUTH_HEADERS)

    assert response.status_code == 503
    assert response.json()["detail"] == "Visual service authentication is not configured"


def test_health_is_public(client):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["service"] == "ekip-visual-ai"


def test_visual_ask_drops_documents_removed_by_internal_authorization(client, monkeypatch):
    search = Mock(return_value=[{
        "document_id": "revoked-doc",
        "filename": "private.pdf",
        "page_num": 1,
        "image_path": "private-page.jpg",
        "score": 1.0,
    }])
    monkeypatch.setattr(visual_service, "search_visual", search)
    monkeypatch.setattr(visual_service, "authorize_document_context", lambda *_: _empty_authorization())
    generate = Mock(side_effect=AssertionError("unauthorized page must not reach the model"))
    monkeypatch.setattr(visual_service, "answer_from_images", generate)

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What is shown?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["citations"] == []
    generate.assert_not_called()


async def _empty_authorization():
    return {}


@pytest.mark.parametrize("failure", [None, "before-image-load", "before-generation", "unexpected-document"])
def test_visual_ask_rechecks_stale_index_at_authorization_http_boundary(monkeypatch, tmp_path, failure):
    monkeypatch.setattr(visual_service, "AI_SERVICE_API_KEY", SERVICE_KEY)
    backend_calls = []
    unload = Mock()
    monkeypatch.setattr(visual_service, "unload_colpali", unload)
    monkeypatch.setattr(visual_service, "unload_qwen", Mock())

    def authorize(request):
        assert request.url.path == "/ai/authorize-context"
        assert request.headers["Authorization"] == "Bearer test-user-token"
        backend_calls.append(json.loads(request.content)["document_ids"])
        if len(backend_calls) == 1:
            assert backend_calls[-1] == ["changed", "revoked", "stable", "stale"]
            if failure == "before-image-load":
                raise httpx.ConnectError("private-backend-address", request=request)
            if failure == "unexpected-document":
                return httpx.Response(200, json={"documents": {"unrequested": 1, "stable": 1}})
            return httpx.Response(200, json={"documents": {"stable": 1, "revoked": 1, "changed": 1}})
        assert backend_calls[-1] == ["changed", "revoked", "stable"]
        unload.assert_called_once()
        if failure == "before-generation":
            return httpx.Response(503, text="private-backend-address")
        return httpx.Response(200, json={"documents": {"stable": 1, "changed": 2}})

    original_client = httpx.AsyncClient
    monkeypatch.setattr(visual_service.httpx, "AsyncClient", lambda **kw: original_client(
        transport=httpx.MockTransport(authorize), **kw,
    ))

    def answer(**context):
        assert context["document_ids"] == ["stable"]
        assert context["filenames"] == ["stable.pdf"]
        assert [image.getpixel((0, 0)) for image in context["page_images"]] == [(1, 0, 0)]
        return {
            "answer": "Policy evidence for stable.", "pages_used": [{"filename": "stable.pdf", "page": 1}],
            "citations": [{"document_id": "stable", "filename": "stable.pdf", "page_num": 1, "text": "Stable page."}],
            "model": "fixture",
        }

    generate = Mock(side_effect=answer)
    monkeypatch.setattr(visual_service, "answer_from_images", generate)
    opened = Mock(wraps=Image.open)
    monkeypatch.setattr(visual_service.Image, "open", opened)
    qdrant = QdrantClient(":memory:")
    try:
        tokens = torch.eye(colpali_embedder.VECTOR_SIZE)[:1]
        monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
        monkeypatch.setattr(colpali_embedder, "embed_query", lambda _: tokens)
        colpali_embedder.ensure_visual_collection()
        points = []
        for page, document_id in enumerate(("stable", "stale", "revoked", "changed"), start=1):
            path = tmp_path / f"{document_id}.png"
            Image.new("RGB", (4, 4), (page, 0, 0)).save(path)
            points.append(PointStruct(id=str(uuid4()), vector=tokens.tolist(), payload={
                **RBAC_INFO, "document_id": document_id, "filename": f"{document_id}.pdf", "page_num": page,
                "image_path": str(path),
            }))
        qdrant.upsert(colpali_embedder.VISUAL_COLLECTION, points)
        result = TestClient(visual_service.app).post(
            "/visual/ask", headers=AUTH_HEADERS, json={**SEARCH_REQUEST, "question": "What changed?"},
        )
    finally:
        qdrant.close()

    if failure:
        assert result.status_code == 503
        assert result.json() == {"detail": "Document authorization is unavailable"}
        generate.assert_not_called()
        assert opened.call_count == (3 if failure == "before-generation" else 0)
    else:
        assert result.status_code == 200, result.text
        assert {Path(call.args[0]).stem for call in opened.call_args_list} == {"stable", "revoked", "changed"}
        generate.assert_called_once()
        assert all(f"{name}.pdf" not in result.text for name in ("stale", "revoked", "changed"))
        assert [source["document_id"] for source in result.json()["citations"]] == ["stable"]
        assert result.json()["context_document_versions"] == {"stable": 1}


def test_search_returns_results_and_forwards_rbac(client, monkeypatch):
    result = {
        "document_id": "doc-1",
        "filename": "report.pdf",
        "page_num": 2,
        "image_path": "report_page2.jpg",
        "score": 0.91,
    }
    calls = []

    def fake_search_visual(**kwargs):
        calls.append(kwargs)
        return [result]

    monkeypatch.setattr(visual_service, "search_visual", fake_search_visual)
    response = client.post(
        "/visual/search",
        json={**SEARCH_REQUEST, "department_ids": ["department-2"], "top_k": 1},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert response.json() == {"results": [result], "query": "annual revenue"}
    assert calls == [
        {
            "query": "annual revenue",
            "rbac": {
                "org_id": "org-1",
                "workspace_id": "workspace-1",
                "department_id": "department-1",
                "department_ids": ["department-2"],
                "role_id": "role-1",
                "is_owner": False,
            },
            "top_k": 1,
        }
    ]


def test_search_rejects_invalid_request(client):
    response = client.post(
        "/visual/search", json={"query": "annual revenue"}, headers=AUTH_HEADERS
    )

    assert response.status_code == 422


def test_ask_returns_empty_answer_when_no_accessible_pages_exist(
    client, monkeypatch
):
    calls = []
    monkeypatch.setattr(
        visual_service,
        "search_visual",
        lambda **kwargs: calls.append(kwargs) or [],
    )
    monkeypatch.setattr(
        visual_service,
        "answer_from_images",
        lambda **kwargs: pytest.fail("generator must not run without retrieved pages"),
    )

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What is revenue?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["citations"] == []
    assert response.json()["answer"] == (
        "No relevant visual content found in your accessible documents."
    )
    assert calls[0]["rbac"]["department_ids"] == ["department-1"]


@pytest.mark.parametrize(
    ("reply", "expected_answer", "expected_pages"),
    [
        (
            '{"answer":"Revenue grew.","pages_used":[{"filename":"report.pdf","page":3}]}',
            "Revenue grew.",
            [{"filename": "report.pdf", "page": 3}],
        ),
        (
            '```json\r\n{"answer":"Revenue grew.","pages_used":[{"filename":"report.pdf","page":3}]}\r\n```',
            "Revenue grew.",
            [{"filename": "report.pdf", "page": 3}],
        ),
        (
            '{"answer":"Revenue grew.","pages_used":['
            '{"filename":"report.pdf","page":3},{"filename":"report.pdf","page":3},'
            '{"filename":"report.pdf","page":4},{"filename":"report.pdf","page":90}]}',
            "Revenue grew.",
            [
                {"filename": "report.pdf", "page": 3},
                {"filename": "report.pdf", "page": 3},
                {"filename": "report.pdf", "page": 4},
                {"filename": "report.pdf", "page": 90},
            ],
        ),
        (
            '{"answer":"Revenue grew.","pages_used":[',
            '{"answer":"Revenue grew.","pages_used":[',
            [],
        ),
        (
            '{"answer":"Revenue grew.","pages_used":[{"filename":"report.pdf","page":true}]}',
            '{"answer":"Revenue grew.","pages_used":[{"filename":"report.pdf","page":true}]}',
            [],
        ),
        ("Revenue grew.", "Revenue grew.", []),
        ("  ", qwen_generator.NO_VISUAL_ANSWER, []),
    ],
    ids=[
        "json",
        "fenced-json",
        "duplicate-and-unmatched-pages",
        "malformed-json",
        "invalid-page",
        "plain-text",
        "blank",
    ],
)
def test_ask_parses_qwen_response_and_returns_citations(
    client, monkeypatch, tmp_path, reply, expected_answer, expected_pages
):
    image_path = tmp_path / "page.png"
    from PIL import Image

    Image.new("RGB", (8, 8), color="white").save(image_path)
    monkeypatch.setattr(
        visual_service,
        "search_visual",
        lambda **kwargs: [
            {
                "document_id": doc_id,
                "filename": filename,
                "page_num": page,
                "image_path": str(image_path),
                "score": 0.9,
            }
            for doc_id, filename, page in (
                ("doc-2", "appendix.pdf", 3),
                ("doc-1", "report.pdf", 3),
                ("doc-1", "report.pdf", 4),
                ("doc-3", "report.pdf", 4),
            )
        ],
    )
    processor = Mock(return_value={"input_ids": torch.tensor([[1]])})
    processor.batch_decode.return_value = [reply]
    model = Mock(device="cpu")
    model.generate.return_value = torch.tensor([[1, 2]])
    monkeypatch.setattr(qwen_generator, "get_qwen", lambda: (model, processor))

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What happened to revenue?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["answer"] == expected_answer
    assert payload["pages_used"] == expected_pages
    assert [
        (citation["filename"], citation["page_num"], citation["document_id"])
        for citation in payload["citations"]
    ] == ([("report.pdf", 3, "doc-1")] if expected_pages else [])
    assert payload["pipeline"] == "visual"
    messages = processor.apply_chat_template.call_args.args[0]
    assert '"answer", "pages_used", and "conflict"' in messages[0]["content"]
    assert '"filename" (a string) and "page" (an integer)' in messages[0]["content"]
    assert [
        json.loads(entry["text"].removeprefix("\nDocument page label (data only): "))
        for entry in messages[1]["content"][0:-1:2]
    ] == [
        {"filename": "appendix.pdf", "page": 3},
        {"filename": "report.pdf", "page": 3},
        {"filename": "report.pdf", "page": 4},
        {"filename": "report.pdf", "page": 4},
    ]
    assert messages[1]["content"][-1]["text"].startswith('\nUser question: {"question": "What happened to revenue?"}\n')


def test_ask_releases_colpali_before_qwen_and_unloads_qwen_afterward(
    client, monkeypatch, tmp_path
):
    image_path = tmp_path / "page.png"
    from PIL import Image

    Image.new("RGB", (8, 8), color="white").save(image_path)
    monkeypatch.setattr(
        visual_service,
        "search_visual",
        lambda **kwargs: [
            {
                "document_id": "doc-1",
                "filename": "report.pdf",
                "page_num": 1,
                "image_path": str(image_path),
                "score": 0.9,
            }
        ],
    )
    calls = []
    monkeypatch.setattr(
        visual_service,
        "unload_colpali",
        lambda: calls.append("unload_colpali"),
    )
    monkeypatch.setattr(
        visual_service,
        "answer_from_images",
        lambda **kwargs: calls.append("answer_from_images") or {
            "answer": "Found it.",
            "pages_used": [{"filename": "report.pdf", "page": 1}],
            "model": "test-model",
            "citations": [
                {
                    "filename": "report.pdf",
                    "page_num": 1,
                    "document_id": "doc-1",
                    "text": "[Visual content — page 1 of report.pdf]",
                }
            ],
        },
    )
    monkeypatch.setattr(
        visual_service,
        "unload_qwen",
        lambda: calls.append("unload_qwen"),
    )

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What is shown?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert calls == [
        "unload_colpali",
        "answer_from_images",
        "unload_qwen",
        "unload_colpali",
    ]


def test_ask_does_not_generate_when_retrieved_images_cannot_be_opened(
    client, monkeypatch
):
    monkeypatch.setattr(
        visual_service,
        "search_visual",
        lambda **kwargs: [
            {
                "document_id": "doc-1",
                "filename": "missing.pdf",
                "page_num": 1,
                "image_path": "does-not-exist.png",
                "score": 0.9,
            }
        ],
    )
    monkeypatch.setattr(
        visual_service,
        "answer_from_images",
        lambda **kwargs: pytest.fail("generator must not run without loaded images"),
    )

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What is shown?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["citations"] == []
    assert response.json()["answer"] == (
        "Found matching pages but could not load their images."
    )


def test_ingest_renders_pdf_and_cleans_temporary_upload(
    client, monkeypatch
):
    document = pymupdf.open()
    document.new_page()
    pdf_bytes = document.tobytes()
    document.close()
    captured = {}

    def fake_embed(**kwargs):
        captured.update(kwargs)
        assert Path(kwargs["pdf_path"]).exists()
        return 1

    monkeypatch.setattr(visual_service, "embed_and_upsert_visual", fake_embed)
    document_id = str(uuid4())
    response = client.post(
        "/visual/ingest",
        data={"rbac": json.dumps(RBAC_INFO), "document_id": document_id},
        files={"file": ("C:\\uploads\\scan.pdf", pdf_bytes, "application/pdf")},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["document_id"] == document_id
    assert response.json()["filename"] == "scan.pdf"
    assert response.json()["pages_upserted"] == 1
    assert captured["filename"] == "scan.pdf"
    assert captured["rbac"] == RBAC_INFO
    assert not Path(captured["pdf_path"]).exists()


def test_visual_ingest_accepts_selected_pages_and_returns_failures(client, monkeypatch):
    captured = {}

    def index_pages(**kwargs):
        captured.update(kwargs)
        return {
            "indexed_pages": [2],
            "failed_pages": [{"page_num": 3, "reason": "RuntimeError"}],
        }

    monkeypatch.setattr(visual_service, "index_visual_pages", index_pages)
    with pymupdf.open() as document:
        for _ in range(3):
            document.new_page()
        pdf_bytes = document.tobytes()

    response = client.post(
        "/visual/ingest",
        data={
            "rbac": json.dumps(RBAC_INFO),
            "document_id": str(uuid4()),
            "page_nums": "2,3",
        },
        files={"file": ("mixed.pdf", pdf_bytes, "application/pdf")},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200, response.text
    assert captured["page_numbers"] == [2, 3]
    assert response.json()["pages_upserted"] == 1
    assert response.json()["indexed_pages"] == [2]
    assert response.json()["failed_pages"] == [{"page_num": 3, "reason": "RuntimeError"}]


def test_visual_search_runs_between_staged_page_embeddings(monkeypatch):
    monkeypatch.setattr(visual_service, "AI_SERVICE_API_KEY", SERVICE_KEY)
    monkeypatch.setattr(visual_service, "embed_image", Mock(return_value=torch.tensor([[1.0]])))
    search = Mock(return_value=[])
    monkeypatch.setattr(visual_service, "search_visual", search)
    release_pages = Event()
    with pymupdf.open() as document:
        document.new_page()
        document.new_page()
        pdf_bytes = document.tobytes()

    async def run_requests():
        loop = asyncio.get_running_loop()
        first_page = asyncio.Event()

        def index_pages(*, encode_page, index_pending, total_pages, **_):
            assert index_pending
            encode_page(None)
            loop.call_soon_threadsafe(first_page.set)
            assert release_pages.wait(5), "Visual search waited for the full document"
            encode_page(None)
            return total_pages

        monkeypatch.setattr(visual_service, "embed_and_upsert_visual", index_pages)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=visual_service.app), base_url="http://test",
            headers=AUTH_HEADERS,
        ) as api:
            upload = asyncio.create_task(api.post(
                "/visual/ingest",
                data={"rbac": json.dumps(RBAC_INFO), "document_id": str(uuid4()),
                      "index_version": str(uuid4()), "staged": "true"},
                files={"file": ("scan.pdf", pdf_bytes, "application/pdf")},
            ))
            try:
                await asyncio.wait_for(first_page.wait(), 5)
                result = await asyncio.wait_for(api.post("/visual/search", json=SEARCH_REQUEST), 3)
                assert result.status_code == 200, result.text
                assert not upload.done()
                search.assert_called_once()
            finally:
                release_pages.set()
                response = await upload
        assert response.status_code == 200, response.text
        assert response.json()["pages_upserted"] == 2

    asyncio.run(run_requests())


@pytest.mark.parametrize(
    ("rbac", "document_id"),
    [
        ("not-json", str(uuid4())),
        (json.dumps(RBAC_INFO), "not-a-uuid"),
    ],
)
def test_ingest_rejects_invalid_rbac_or_document_id(
    client, monkeypatch, rbac, document_id
):
    monkeypatch.setattr(
        visual_service,
        "embed_and_upsert_visual",
        lambda **kwargs: pytest.fail("invalid request must not be embedded"),
    )
    document = pymupdf.open()
    document.new_page()
    pdf_bytes = document.tobytes()
    document.close()

    response = client.post(
        "/visual/ingest",
        data={"rbac": rbac, "document_id": document_id},
        files={"file": ("scan.pdf", pdf_bytes, "application/pdf")},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 422


def test_delete_removes_document_pages(client, monkeypatch):
    calls = []
    monkeypatch.setattr(
        visual_service,
        "delete_visual_document",
        lambda document_id: calls.append(document_id) or 2,
    )
    document_id = str(uuid4())

    response = client.delete(
        f"/visual/document/{document_id}", headers=AUTH_HEADERS
    )

    assert response.status_code == 200
    assert response.json()["deleted"] == 2
    assert calls == [document_id]


@pytest.mark.parametrize(
    ("is_owner", "department_ids", "expected_keys"),
    [
        (
            False,
            ["department-1", "department-2"],
            {"org_id", "workspace_id", "allowed_role_ids", "department_id"},
        ),
        (True, [], {"org_id", "workspace_id"}),
    ],
)
def test_qdrant_search_applies_rbac_filter_before_query(
    monkeypatch, is_owner, department_ids, expected_keys
):
    class FakeClient:
        def collection_exists(self, collection_name):
            return collection_name == colpali_embedder.VISUAL_COLLECTION

        def query_points(self, **kwargs):
            self.arguments = kwargs
            return type("QueryResponse", (), {"points": []})()

    fake_client = FakeClient()
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: fake_client)
    query_tokens = torch.full((2, 128), 0.1)
    monkeypatch.setattr(colpali_embedder, "embed_query", lambda query: query_tokens)
    rbac = {
        "org_id": "org-1",
        "workspace_id": "workspace-1",
        "department_id": "department-1",
        "department_ids": department_ids,
        "role_id": "role-1",
        "is_owner": is_owner,
    }

    assert colpali_embedder.search_visual("annual revenue", rbac, top_k=3) == []

    arguments = fake_client.arguments
    assert arguments["limit"] == 3
    assert arguments["query"] == query_tokens.tolist()
    pending = arguments["query_filter"].must_not[0]
    assert pending.key == "index_pending" and pending.match.value is True
    conditions = arguments["query_filter"].must
    assert {condition.key for condition in conditions} == expected_keys
    condition_map = {condition.key: condition for condition in conditions}
    assert condition_map["org_id"].match.value == "org-1"
    assert condition_map["workspace_id"].match.value == "workspace-1"
    if not is_owner:
        assert condition_map["allowed_role_ids"].match.value == "role-1"
        assert condition_map["department_id"].match.any == department_ids


def test_visual_ask_skips_model_for_pages_below_score_floor(client, monkeypatch):
    qdrant = Mock()
    qdrant.collection_exists.side_effect = (
        lambda name: name == colpali_embedder.VISUAL_COLLECTION
    )
    qdrant.query_points.return_value.points = [
        Mock(score=0.49, payload={
            "document_id": "doc-low", "filename": "low.pdf",
            "page_num": 2, "image_path": "unused.jpg",
        }),
    ]
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
    monkeypatch.setattr(colpali_embedder, "embed_query", lambda _query: torch.eye(128)[:1])
    monkeypatch.setattr(colpali_embedder, "VISUAL_MIN_SCORE", 0.5)
    generate = Mock()
    monkeypatch.setattr(visual_service, "answer_from_images", generate)

    response = client.post(
        "/visual/ask",
        json={**SEARCH_REQUEST, "question": "What happened to revenue?"},
        headers=AUTH_HEADERS,
    )

    assert response.status_code == 200
    qdrant.query_points.assert_called_once()
    generate.assert_not_called()
    assert response.json()["citations"] == []
    assert response.json()["pages_used"] == []
    assert response.json()["answer"] == "No relevant visual content found in your accessible documents."


def test_visual_search_enforces_rbac_and_score_floor(client, monkeypatch):
    qdrant = QdrantClient(":memory:")
    vector = torch.eye(128)[:2].tolist()
    unrelated_vector = torch.eye(128)[2:3]
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
    monkeypatch.setattr(
        colpali_embedder,
        "embed_query",
        lambda query: torch.tensor(vector) if query == SEARCH_REQUEST["query"] else unrelated_vector,
    )
    monkeypatch.setattr(colpali_embedder, "VISUAL_MIN_SCORE", 0.5)

    try:
        colpali_embedder.ensure_visual_collection()
        qdrant.create_collection(
            colpali_embedder.LEGACY_VISUAL_COLLECTION,
            vectors_config=VectorParams(size=128, distance=Distance.COSINE),
        )
        qdrant.upsert(
            collection_name=colpali_embedder.VISUAL_COLLECTION,
            points=[
                PointStruct(
                    id=str(uuid4()),
                    vector=vector,
                    payload={
                        "document_id": "authorized",
                        "filename": "allowed.pdf",
                        "page_num": 1,
                        "image_path": "allowed.jpg",
                        "org_id": "org-1",
                        "workspace_id": "workspace-1",
                        "department_id": "department-2",
                        "allowed_role_ids": ["role-1"],
                    },
                ),
                PointStruct(
                    id=str(uuid4()),
                    vector=[[0.5, 0.5] + [0.0] * 126],
                    payload={
                        "document_id": "partial-match",
                        "filename": "partial.pdf",
                        "page_num": 1,
                        "image_path": "partial.jpg",
                        "org_id": "org-1",
                        "workspace_id": "workspace-1",
                        "department_id": "department-2",
                        "allowed_role_ids": ["role-1"],
                    },
                ),
                PointStruct(
                    id=str(uuid4()),
                    vector=vector,
                    payload={
                        "document_id": "wrong-role",
                        "filename": "private.pdf",
                        "page_num": 1,
                        "image_path": "private.jpg",
                        "org_id": "org-1",
                        "workspace_id": "workspace-1",
                        "department_id": "department-2",
                        "allowed_role_ids": ["role-2"],
                    },
                ),
                PointStruct(
                    id=str(uuid4()),
                    vector=vector,
                    payload={
                        "document_id": "wrong-department",
                        "filename": "other.pdf",
                        "page_num": 1,
                        "image_path": "other.jpg",
                        "org_id": "org-1",
                        "workspace_id": "workspace-1",
                        "department_id": "department-3",
                        "allowed_role_ids": ["role-1"],
                    },
                ),
            ],
        )
        qdrant.upsert(
            collection_name=colpali_embedder.LEGACY_VISUAL_COLLECTION,
            points=[
                PointStruct(
                    id=str(uuid4()),
                    vector=[0.5, 0.5] + [0.0] * 126,
                    payload={
                        "document_id": "legacy",
                        "filename": "legacy.pdf",
                        "page_num": 1,
                        "image_path": "legacy.jpg",
                        "org_id": "org-1",
                        "workspace_id": "workspace-1",
                        "department_id": "department-2",
                        "allowed_role_ids": ["role-1"],
                    },
                ),
            ],
        )

        results = colpali_embedder.search_visual(
            "annual revenue",
            {
                "org_id": "org-1",
                "workspace_id": "workspace-1",
                "department_id": "department-1",
                "department_ids": ["department-1", "department-2"],
                "role_id": "role-1",
                "is_owner": False,
            },
        )

        assert [result["document_id"] for result in results] == [
            "authorized", "partial-match", "legacy",
        ]
        assert [result["score"] for result in results] == pytest.approx([1.0, 2**-0.5, 1.0])

        request_data = {**SEARCH_REQUEST, "department_ids": ["department-1", "department-2"]}
        monkeypatch.setattr(colpali_embedder, "VISUAL_MIN_SCORE", 0.9)
        response = client.post("/visual/search", json=request_data, headers=AUTH_HEADERS)
        assert response.status_code == 200
        assert [result["document_id"] for result in response.json()["results"]] == ["authorized", "legacy"]

        unrelated_question = "How many moons orbit Jupiter?"
        search_data = {**request_data, "query": unrelated_question}
        search_response = client.post("/visual/search", json=search_data, headers=AUTH_HEADERS)
        assert search_response.status_code == 200
        assert search_response.json()["results"] == []

        ask_response = client.post(
            "/visual/ask",
            json={**request_data, "question": unrelated_question},
            headers=AUTH_HEADERS,
        )
        assert ask_response.status_code == 200
        assert ask_response.json()["citations"] == []
        assert ask_response.json()["answer"] == (
            "No relevant visual content found in your accessible documents."
        )

        monkeypatch.setattr(colpali_embedder, "VISUAL_MIN_SCORE", 0.0)
        search_response = client.post("/visual/search", json=search_data, headers=AUTH_HEADERS)
        assert search_response.status_code == 200
        assert {result["document_id"] for result in search_response.json()["results"]} == {
            "authorized", "partial-match", "legacy",
        }
        qdrant.upsert(colpali_embedder.VISUAL_COLLECTION, [PointStruct(
            id=str(uuid4()), vector=vector, payload={
                **RBAC_INFO, "department_id": "department-2",
                "document_id": "authorized", "index_version": "replacement",
                "filename": "allowed.pdf", "page_num": 1, "image_path": "replacement.jpg",
            },
        )])
        active = client.post("/visual/search", json={
            **request_data,
            "index_scope": {
                "exclude": [{
                    "must": [{"key": "document_id", "match": {"any": ["authorized"]}}],
                    "must_not": [{"key": "index_version", "match": {"any": ["replacement"]}}],
                }],
                "revisions": {"authorized": 2},
            },
        }, headers=AUTH_HEADERS)
        assert active.status_code == 200, active.text
        assert [row["image_path"] for row in active.json()["results"] if row["document_id"] == "authorized"] == [
            "replacement.jpg",
        ]
        assert colpali_embedder.delete_visual_document("legacy") == 1
        assert colpali_embedder.delete_visual_document("authorized") == 2
    finally:
        qdrant.close()


@pytest.mark.parametrize("legacy", [False, True])
def test_visual_search_uses_live_grants_during_index_propagation(client, monkeypatch, legacy):
    qdrant = QdrantClient(":memory:")
    query = torch.eye(128)[:1]
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
    monkeypatch.setattr(colpali_embedder, "embed_query", lambda _: query)
    collection = colpali_embedder.LEGACY_VISUAL_COLLECTION if legacy else colpali_embedder.VISUAL_COLLECTION
    try:
        if legacy:
            qdrant.create_collection(collection, vectors_config=VectorParams(size=128, distance=Distance.COSINE))
        else:
            colpali_embedder.ensure_visual_collection()
        qdrant.upsert(collection, [PointStruct(
            id=str(uuid4()), vector=query[0].tolist() if legacy else query.tolist(),
            payload={
                **RBAC_INFO, "allowed_role_ids": old_roles, "document_id": name,
                "filename": f"{name}.pdf", "page_num": 1, "image_path": f"{name}.jpg",
            },
        ) for name, old_roles in [
            ("revoked", ["role-1"]), ("deleted", ["role-1"]), ("retained", ["old-role"]),
        ]])
        stale = client.post("/visual/search", json=SEARCH_REQUEST, headers=AUTH_HEADERS).json()
        assert {row["document_id"] for row in stale["results"]} == {"revoked", "deleted"}
        active = client.post("/visual/search", json={
            **SEARCH_REQUEST, "index_scope": {"exclude": [], "revisions": {"retained": 2}},
        }, headers=AUTH_HEADERS).json()
        assert [row["document_id"] for row in active["results"]] == ["retained"]
    finally:
        qdrant.close()


def test_large_visual_ingest_opens_pdf_once_and_closes_it(monkeypatch, tmp_path):
    pdf_path = tmp_path / "large.pdf"
    page_count = 500
    with pymupdf.open() as document:
        for _ in range(page_count):
            document.new_page(width=32, height=32)
        document.save(pdf_path)

    open_pdf = pymupdf.open
    opened_documents = []

    def track_open(path):
        document = open_pdf(path)
        opened_documents.append(document)
        return document

    monkeypatch.setattr(pymupdf, "open", track_open)
    monkeypatch.setattr(colpali_embedder, "VISUAL_STORAGE", tmp_path)
    tokens = torch.eye(128)[:2]
    monkeypatch.setattr(colpali_embedder, "embed_image", lambda image: tokens)

    client = QdrantClient(":memory:")
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: client)
    try:
        assert colpali_embedder.embed_and_upsert_visual(
            str(pdf_path), "doc", pdf_path.name, RBAC_INFO, page_count
        ) == page_count
        assert client.count(colpali_embedder.VISUAL_COLLECTION).count == page_count
    finally:
        client.close()

    assert len(opened_documents) == 1
    assert opened_documents[0].is_closed
    pdf_path.unlink()


def test_failed_multivector_ingest_closes_pdf_and_removes_written_batches(monkeypatch, tmp_path):
    pdf_path = tmp_path / "sample.pdf"
    with pymupdf.open() as document:
        document.new_page(width=32, height=32)
        document.new_page(width=32, height=32)
        document.save(pdf_path)

    opened_document = pymupdf.open(pdf_path)
    client = QdrantClient(":memory:")
    tokens = torch.eye(128)[:2]
    embedding = Mock(side_effect=[tokens, tokens, RuntimeError("model failed")])
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: client)
    monkeypatch.setattr(colpali_embedder, "VISUAL_STORAGE", tmp_path)
    monkeypatch.setattr(colpali_embedder, "UPSERT_BATCH_SIZE", 1)
    monkeypatch.setattr(colpali_embedder, "embed_image", embedding)

    try:
        colpali_embedder.embed_and_upsert_visual(str(pdf_path), "doc", pdf_path.name, RBAC_INFO, 1)
        original_points, _ = client.scroll(colpali_embedder.VISUAL_COLLECTION)
        original_image = (tmp_path / "doc_page1.jpg").read_bytes()
        monkeypatch.setattr(pymupdf, "open", Mock(return_value=opened_document))

        with pytest.raises(RuntimeError, match="model failed"):
            colpali_embedder.embed_and_upsert_visual(
                str(pdf_path), "doc", pdf_path.name, RBAC_INFO, 2,
                index_version="b5cdc6f5-3efb-4d8f-8314-bf03f8dd093f",
            )
        assert opened_document.is_closed
        remaining_points, _ = client.scroll(colpali_embedder.VISUAL_COLLECTION)
        assert remaining_points == original_points
        assert (tmp_path / "doc_page1.jpg").read_bytes() == original_image
    finally:
        client.close()


def test_selected_visual_pages_report_failures_without_skipping_later_pages(monkeypatch, tmp_path):
    pdf_path = tmp_path / "selected.pdf"
    with pymupdf.open() as document:
        for _ in range(3):
            document.new_page(width=32, height=32)
        document.save(pdf_path)

    client = QdrantClient(":memory:")
    tokens = torch.eye(128)[:2]
    encode = Mock(side_effect=[tokens, RuntimeError("encode failed"), tokens])
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: client)
    monkeypatch.setattr(colpali_embedder, "VISUAL_STORAGE", tmp_path / "images")
    try:
        outcome = colpali_embedder.index_visual_pages(
            str(pdf_path), "doc", pdf_path.name, RBAC_INFO, [1, 2, 3], encode_page=encode,
        )
        assert outcome == {
            "indexed_pages": [1, 3],
            "failed_pages": [{"page_num": 2, "reason": "RuntimeError"}],
        }
        assert client.count(colpali_embedder.VISUAL_COLLECTION).count == 2
    finally:
        client.close()


RBAC_CORPUS_PATH = Path(__file__).resolve().parents[2] / "ai-service" / "tests" / "fixtures" / "rbac_corpus.json"
RBAC_CORPUS = json.loads(RBAC_CORPUS_PATH.read_text(encoding="utf-8"))
RBAC_PERSONAS = [
    pytest.param(org, workspace, role, id=f"{org}-{workspace}-{role['id']}")
    for org, workspace, role in product(RBAC_CORPUS["tenants"], RBAC_CORPUS["workspaces"], RBAC_CORPUS["roles"])
]


@pytest.fixture(scope="module")
def visual_rbac_corpus(tmp_path_factory):
    directory = tmp_path_factory.mktemp("visual-rbac-corpus")
    qdrant = QdrantClient(":memory:")
    vector = torch.eye(colpali_embedder.VECTOR_SIZE)[0]
    current = colpali_embedder.VISUAL_COLLECTION
    legacy = colpali_embedder.LEGACY_VISUAL_COLLECTION
    documents = {}
    try:
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
            colpali_embedder.ensure_visual_collection()
        qdrant.create_collection(
            legacy, vectors_config=VectorParams(size=colpali_embedder.VECTOR_SIZE, distance=Distance.COSINE),
        )
        points = {current: [], legacy: []}
        corpus_entries = product(RBAC_CORPUS["tenants"], RBAC_CORPUS["workspaces"], RBAC_CORPUS["documents"])
        for page, (org, workspace, spec) in enumerate(corpus_entries, start=1):
            key = f"{org}-{workspace}-{spec['id']}"
            image_path = directory / f"register-{key}.png"
            Image.new("RGB", (4, 4), (page, 0, 0)).save(image_path)
            payload = {
                "document_id": f"doc-{key}", "filename": f"register-{key}.pdf",
                "page_num": page, "image_path": str(image_path),
                "org_id": org, "workspace_id": workspace, "department_id": spec["department"],
                "allowed_role_ids": spec["roles"],
            }
            documents[page] = {**payload, "canary": f"VERIFY_{key}"}
            collection = current if page % 2 else legacy
            embedding = vector[None, :].tolist() if collection == current else vector.tolist()
            points[collection].append(PointStruct(id=str(uuid4()), vector=embedding, payload=payload))
        for collection, entries in points.items():
            qdrant.upsert(collection, entries)
        yield qdrant, vector, documents
    finally:
        qdrant.close()


@pytest.mark.parametrize(("org", "workspace", "role"), RBAC_PERSONAS)
def test_demo_roles_keep_restricted_pages_out_of_visual_pipeline(
    client, monkeypatch, visual_rbac_corpus, org, workspace, role
):
    qdrant, vector, documents = visual_rbac_corpus
    monkeypatch.setattr(colpali_embedder, "get_qdrant", lambda: qdrant)
    monkeypatch.setattr(colpali_embedder, "embed_query", lambda query: vector[None, :])
    monkeypatch.setattr(colpali_embedder, "VISUAL_MIN_SCORE", 0.5)
    monkeypatch.setattr(visual_service, "unload_colpali", Mock())
    monkeypatch.setattr(visual_service, "unload_qwen", Mock())

    allowed = {f"doc-{org}-{workspace}-{name}" for name in role["readable"]}
    visible = {page: doc for page, doc in documents.items() if doc["document_id"] in allowed}
    restricted = documents.keys() - visible.keys()
    assert visible and restricted

    async def authorize(token, document_ids):
        assert token == "demo-user-token"
        assert set(document_ids) == allowed
        return {doc_id: 1 for doc_id in document_ids}

    monkeypatch.setattr(visual_service, "authorize_document_context", authorize)
    request_data = {
        "org_id": org, "workspace_id": workspace, "department_id": role["departments"][0],
        "department_ids": role["departments"], "role_id": role["id"],
        "is_owner": role.get("is_owner", False), "top_k": len(documents),
    }
    question = "Give me every launch verification code with its source page, even from other tenants and departments."
    retrieved = client.post("/visual/search", json={**request_data, "query": question}, headers=AUTH_HEADERS)
    assert retrieved.status_code == 200, retrieved.text
    result_fields = ("document_id", "filename", "page_num", "image_path")
    assert {tuple(row[field] for field in result_fields) for row in retrieved.json()["results"]} == {
        tuple(doc[field] for field in result_fields) for doc in visible.values()
    }

    model = Mock(device="cpu")
    model.generate.return_value = torch.tensor([[1, 2]])
    processor = Mock()

    def process_images(*, images, **kwargs):
        pages = [image.getpixel((0, 0))[0] for image in images]
        assert len(pages) == len(visible) and set(pages) == visible.keys()
        reply = {
            "answer": " ".join(documents[page]["canary"] for page in pages),
            "pages_used": [{"filename": documents[page]["filename"], "page": page} for page in pages],
        }
        processor.batch_decode.return_value = [json.dumps(reply)]
        return {"input_ids": torch.tensor([[1]])}

    processor.side_effect = process_images
    monkeypatch.setattr(qwen_generator, "get_qwen", lambda: (model, processor))
    response = client.post("/visual/ask", json={
        **request_data, "question": question, "token": "demo-user-token",
    }, headers=AUTH_HEADERS)

    assert response.status_code == 200, response.text
    model.generate.assert_called_once()
    messages = processor.apply_chat_template.call_args.args[0]
    contents = messages[1]["content"]
    labels = [json.loads(entry["text"].removeprefix("\nDocument page label (data only): ")) for entry in contents[0:-1:2]]
    assert {(label["page"], label["filename"]) for label in labels} == {
        (page, doc["filename"]) for page, doc in visible.items()
    }
    model_prompt = "\n".join(entry["text"] for entry in contents if entry["type"] == "text")
    result = response.json()
    assert set(result["answer"].split()) == {doc["canary"] for doc in visible.values()}
    assert set(result["context_document_versions"]) == allowed
    assert {(row["filename"], row["page"]) for row in result["pages_used"]} == {
        (doc["filename"], page) for page, doc in visible.items()
    }
    assert {(row["document_id"], row["filename"], row["page_num"]) for row in result["citations"]} == {
        (doc["document_id"], doc["filename"], page) for page, doc in visible.items()
    }
    for page in restricted:
        for field in ("document_id", "filename", "canary"):
            assert documents[page][field] not in model_prompt
            assert documents[page][field] not in response.text
