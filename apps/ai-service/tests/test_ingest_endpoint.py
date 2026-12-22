import asyncio
import json
from io import BytesIO
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4
from zipfile import ZipFile

import httpx
import pymupdf
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from qdrant_client import QdrantClient

import main
from chunking import chunk_document
from chunking.sliding_window import DEFAULT_CHUNK_SIZE_WORDS, DEFAULT_OVERLAP_WORDS
from embeddings import qdrant_client
from embeddings import service as embeddings_service
from embeddings.rbac_schema import RBACMetadata
from ingestion import ingest_document
from ingestion.parsers import pdf_parser
from retrieval.rbac_filter import fetch_authorized_chunks
from retrieval.schema import RBACContext


def test_search_stays_responsive_during_staged_ingestion(monkeypatch, stub_ask_index, stub_sparse_index):
    release_parser = Event()
    scope = {
        "org_id": "org",
        "workspace_id": "workspace",
        "department_id": "department",
        "role_id": "role",
        "is_owner": False,
    }
    document_id, attempt = str(uuid4()), str(uuid4())
    service_key = "ingestion-worker-test-key-32-characters"
    client = QdrantClient(":memory:")
    from qdrant_client.models import SparseVectorParams, VectorParams, Distance
    client.create_collection(qdrant_client.COLLECTION_NAME,
                             vectors_config={"dense": VectorParams(size=1, distance=Distance.COSINE)},
                             sparse_vectors_config={"sparse": SparseVectorParams()})
    monkeypatch.setattr(qdrant_client, "_write_client", client)
    monkeypatch.setattr(qdrant_client, "_client", client)
    monkeypatch.setattr(embeddings_service, "ensure_collection", lambda: None)
    monkeypatch.setattr(embeddings_service, "get_write_client", lambda: client)
    monkeypatch.setattr(embeddings_service, "embed_texts", lambda texts: [[1.0] for _ in texts])
    monkeypatch.setattr(main, "has_visual_docs", lambda _rbac: False)
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", service_key)
    seed = SimpleNamespace(
        document_id=str(uuid4()), filename="published.txt", file_type="txt", page_num=1,
        chunk_index=0, text="Published search result", sheet_name=None, cell_range=None, coordinates=None,
        chunk_id=str(uuid4()),
    )
    embeddings_service.embed_and_upsert(
        [seed], RBACMetadata(
            org_id="org", workspace_id="workspace", department_id="department",
            allowed_role_ids=["role"], uploaded_by="uploader",
        ),
    )

    stub_ask_index(seed.document_id)

    async def run_requests():
        parser_started = asyncio.Event()
        loop = asyncio.get_running_loop()
        reports = []

        def blocking_parser(file_path, filename):
            loop.call_soon_threadsafe(parser_started.set)
            assert release_parser.wait(5), "Search blocked behind the parser"
            return ingest_document(file_path, filename)

        def progress(token, endpoint, **details):
            assert token == ""
            assert endpoint == f"/ai/ingestion-jobs/{document_id}/progress"
            assert details["attempt"] == attempt
            assert main.progress_headers(token, details) == {"x-ekip-service-key": service_key}
            reports.append(details["progress"])

        async def async_progress(token, endpoint, **details):
            progress(token, endpoint, **details)

        async def search(_query, rbac, _token, **kwargs):
            chunks = await asyncio.to_thread(fetch_authorized_chunks, rbac)
            return {"answer": chunks[0]["text"], "sources": [], "model": "fixture",
                    "has_answer": True, "pipeline": "text"}

        monkeypatch.setattr(main, "ingest_document", blocking_parser)
        monkeypatch.setattr(main, "report_progress", async_progress)
        monkeypatch.setattr(main, "report_progress_sync", progress)
        monkeypatch.setattr(main, "run_text_pipeline", search)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=main.app), base_url="http://test",
            headers={"x-ekip-service-key": service_key},
        ) as api:
            upload = asyncio.create_task(api.post(
                "/ingest",
                data={"rbac": json.dumps(scope), "document_id": document_id,
                      "index_version": attempt, "staged": "true"},
                files={"file": ("staged.txt", b"A new document waiting for publication.", "text/plain")},
            ))
            try:
                await asyncio.wait_for(parser_started.wait(), 5)
                answer = await asyncio.wait_for(
                    api.post("/ask", json={"query": "What is published?", "rbac": scope,
                                           "token": "user", "request_id": str(uuid4())}),
                    3,
                )
                assert answer.status_code == 200, answer.text
                assert answer.json()["answer"] == seed.text
                assert not upload.done()
            finally:
                release_parser.set()
                response = await upload
        assert response.status_code == 200, response.text
        assert reports[0] == 10 and reports[-1] == 90
        points, _ = client.scroll(qdrant_client.COLLECTION_NAME)
        assert [p.payload["index_version"] for p in points if p.payload.get("index_pending")] == [attempt]
        visible = fetch_authorized_chunks(RBACContext(**scope, allowed_role_ids=["role"]))
        assert [point["document_id"] for point in visible] == [seed.document_id]

    asyncio.run(run_requests())


def test_qdrant_collection_setup_uses_separate_read_and_write_timeouts(monkeypatch):
    monkeypatch.setattr(qdrant_client, "_client", None)
    monkeypatch.setattr(qdrant_client, "_write_client", None)
    monkeypatch.setattr(qdrant_client, "QDRANT_TIMEOUT", 3)
    monkeypatch.setattr(qdrant_client, "QDRANT_WRITE_TIMEOUT", 75)
    requests = []

    def send(_client, request):
        if request.url.path == "/":
            return httpx.Response(200, json={"title": "qdrant", "version": "1.19.2"})
        requests.append((request.method, request.url.path, request.extensions["timeout"]["read"]))
        if request.method == "GET" and request.url.path == "/collections":
            result = {"collections": []}
        elif request.method == "GET":
            result = {
                "status": "green",
                "optimizer_status": "ok",
                "segments_count": 1,
                "config": {
                    "params": {"vectors": {"dense": {"size": qdrant_client.VECTOR_SIZE, "distance": "Cosine"}}},
                    "hnsw_config": {"m": 16, "ef_construct": 100, "full_scan_threshold": 10000},
                    "optimizer_config": {
                        "deleted_threshold": 0.2,
                        "vacuum_min_vector_number": 1000,
                        "default_segment_number": 1,
                        "flush_interval_sec": 5,
                    },
                    "wal_config": {"wal_capacity_mb": 32, "wal_segments_ahead": 0},
                },
                "payload_schema": {},
            }
        elif request.url.path.endswith("/index"):
            result = {"operation_id": 1, "status": "completed"}
        else:
            result = True
        return httpx.Response(200, json={"result": result, "status": "ok", "time": 0})

    monkeypatch.setattr(httpx.Client, "send", send)
    qdrant_client.ensure_collection()

    collection_path = f"/collections/{qdrant_client.COLLECTION_NAME}"
    assert requests[:2] == [
        ("GET", "/collections", 3),
        ("PUT", collection_path, 75),
    ]
    assert requests[2:] == [
        ("GET", collection_path, 3),
        *(("PUT", f"{collection_path}/index", 75),) * len(qdrant_client.RBAC_PAYLOAD_INDEXES),
    ]


def test_ingest_xlsx_writes_sheet_names_to_qdrant(tmp_path, monkeypatch, stub_sparse_index):
    workbook = Workbook()
    inventory = workbook.active
    inventory.title = "Current Inventory"
    inventory.append(["Item"])
    inventory.append([" ".join(["widget"] * 250)])
    archive = workbook.create_sheet("Archive")
    archive.append(["Item"])
    archive.append([])
    archive.append([])
    archive.append(["Gadget"])
    inventory.append([])
    inventory.append(["Cable"])
    path = tmp_path / "inventory.xlsx"
    workbook.save(path)
    workbook.close()

    client = Mock()
    monkeypatch.setattr(embeddings_service, "refresh_latest", Mock())
    monkeypatch.setattr(embeddings_service, "ensure_collection", lambda: None)
    monkeypatch.setattr(embeddings_service, "get_write_client", lambda: client)
    monkeypatch.setattr(embeddings_service, "embed_texts", lambda texts: [[1.0] for _ in texts])
    rbac = RBACMetadata(
        org_id="org-1",
        workspace_id="workspace-1",
        department_id="department-1",
        allowed_role_ids=["role-admin"],
        uploaded_by="user-1",
    )

    result = ingest_document(str(path), path.name)
    assert result.warning is None
    assert [(page.sheet_name, page.page_num) for page in result.pages] == [
        ("Current Inventory", 2), ("Current Inventory", 4), ("Archive", 4),
    ]
    chunks = chunk_document(result, "xlsx-doc")
    assert embeddings_service.embed_and_upsert(chunks, rbac) == 3

    client.upsert.assert_called_once()
    points = client.upsert.call_args.kwargs["points"]
    assert [(point.payload["sheet_name"], point.payload["page_num"]) for point in points] == [
        ("Current Inventory", 2),
        ("Current Inventory", 4),
        ("Archive", 4),
    ]
    assert {point.payload["index_version"] for point in points} == {"xlsx-doc"}

    version = "b5cdc6f5-3efb-4d8f-8314-bf03f8dd093f"
    assert embeddings_service.embed_and_upsert(chunks, rbac, index_version=version) == 3
    replacement = client.upsert.call_args.kwargs["points"]
    assert {point.payload["index_version"] for point in replacement} == {version}
    assert {point.id for point in replacement}.isdisjoint(point.id for point in points)


def test_ingest_xlsx_names_cells_beyond_header_width(tmp_path):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Inventory"
    sheet.append(["Item", "Price", "Stock", "Location", "Supplier", "Status"])
    sheet.append(["Widget", 250, 12, "Aisle 4", "Acme", "Active", "Oversized", 0])
    sheet.append([])
    sheet.append(["Gadget", None, None, None, None, "Active", None, False])
    sheet.append(["Cable", 5])
    path = tmp_path / "inventory.xlsx"
    workbook.save(path)
    workbook.close()

    result = ingest_document(str(path), path.name)

    assert [(page.page_num, page.text) for page in result.pages] == [
        (
            2,
            "Sheet: Inventory | Item: Widget | Price: 250 | Stock: 12 | Location: Aisle 4"
            " | Supplier: Acme | Status: Active | Column 7: Oversized | Column 8: 0",
        ),
        (4, "Sheet: Inventory | Item: Gadget | Status: Active | Column 8: False"),
        (5, "Sheet: Inventory | Item: Cable | Price: 5"),
    ]


@pytest.mark.parametrize("searchable_data", [True, False])
def test_ingest_xlsx_reports_uncached_formulas(monkeypatch, caplog, searchable_data):
    workbook = Workbook()
    workbook.active.append(["Item", "Count", "Available", "Notes", "=1+1"])
    if searchable_data:
        workbook.active.append(["Widget", "=1-1", "=1=0", '=""', None])
    workbook.create_sheet("Other").append(["Total"])
    workbook["Other"].append(["=2+2"])
    original = BytesIO()
    workbook.save(original)
    workbook.close()

    # openpyxl writes formulas without caches. Supply results for three cells.
    upload = BytesIO()
    with ZipFile(original) as source, ZipFile(upload, "w") as target:
        for name in source.namelist():
            content = source.read(name)
            if name == "xl/worksheets/sheet1.xml":
                content = content.replace(
                    b'<c r="B2"><f>1-1</f><v></v></c>',
                    b'<c r="B2"><f>1-1</f><v>0</v></c>',
                ).replace(
                    b'<c r="C2"><f>1=0</f><v></v></c>',
                    b'<c r="C2" t="b"><f>1=0</f><v>0</v></c>',
                ).replace(b'<c r="D2">', b'<c r="D2" t="str">')
            target.writestr(name, content)

    async def fake_report_progress(*args, **kwargs):
        return None

    embed = Mock(return_value=1)
    service_key = "test-service-key-12345678901234567890"
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", service_key)
    monkeypatch.setattr(main, "report_progress", fake_report_progress)
    monkeypatch.setattr(embeddings_service, "embed_and_upsert", embed)
    response = TestClient(main.app).post(
        "/ingest",
        data={
            "rbac": (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin"}'
            ),
            "document_id": "8c91ea18-102d-4d4a-ad80-f2c71af8d84c",
            "token": "test-token",
        },
        files={"file": ("inventory.xlsx", upload.getvalue())},
        headers={"x-ekip-service-key": service_key},
    )

    warning = (
        "Cached results are missing for 2 XLSX formula cells. "
        "Recalculate and save the workbook, then upload it again."
    )
    assert warning in caplog.text
    if searchable_data:
        assert response.status_code == 200
        assert response.json()["warning"] == warning
        assert response.json()["status"] == "Indexed"
        assert [chunk.text for chunk in embed.call_args.args[0]] == [
            "Sheet: Sheet | Item: Widget | Count: 0 | Available: False",
        ]
    else:
        assert response.status_code == 422
        assert response.json()["detail"] == warning
        embed.assert_not_called()


def test_ingest_keeps_text_pdf_with_logo_and_figure_text_only(monkeypatch):
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', 'test-service-key-12345678901234567890')
    report_text = 'This report contains searchable text alongside a logo and a figure.'
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((72, 100), report_text)
        logo = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 40, 20))
        logo.clear_with(64)
        page.insert_image(pymupdf.Rect(20, 20, 60, 40), pixmap=logo)
        figure = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 200, 100))
        figure.clear_with(192)
        page.insert_image(pymupdf.Rect(72, 150, 272, 250), pixmap=figure)
        expected_bytes = pdf.tobytes()

    parsed = {}
    reported_stages = []
    ingest_document = main.ingest_document

    def record_ingest_document(file_path, filename):
        with open(file_path, 'rb') as uploaded_file:
            parsed['bytes'] = uploaded_file.read()
        parsed['filename'] = filename
        return ingest_document(file_path, filename)

    def unexpected_visual_client(**kwargs):
        pytest.fail('A text PDF with a logo and a figure should skip visual ingestion')

    async def fake_report_progress(token, endpoint, **details):
        reported_stages.append(details)

    def fake_embed_and_upsert(chunks, metadata, progress_callback=None, *, created_at=None):
        assert [chunk.text for chunk in chunks] == [report_text]
        if progress_callback:
            progress_callback('Writing chunks to the searchable index')
        return len(chunks)

    monkeypatch.setattr(main, 'ingest_document', record_ingest_document)
    monkeypatch.setattr(main.httpx, 'AsyncClient', unexpected_visual_client)
    monkeypatch.setattr(main, 'report_progress', fake_report_progress)
    monkeypatch.setattr(
        main,
        'report_progress_sync',
        lambda token, endpoint, **details: reported_stages.append(details),
    )
    monkeypatch.setattr(
        'embeddings.service.embed_and_upsert',
        fake_embed_and_upsert,
    )

    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin",'
                '"allowed_role_ids":["role-admin"]}'
            ),
            'document_id': '8c91ea18-102d-4d4a-ad80-f2c71af8d84c',
            'token': 'test-token',
        },
        files={'file': ('report.pdf', expected_bytes, 'application/pdf')},
        headers={'x-ekip-service-key': 'test-service-key-12345678901234567890'},
    )

    assert response.status_code == 200
    assert parsed == {'bytes': expected_bytes, 'filename': 'report.pdf'}
    assert response.json()['filename'] == 'report.pdf'
    assert response.json()['document_id'] == '8c91ea18-102d-4d4a-ad80-f2c71af8d84c'
    assert response.json()['chunk_count'] == 1
    assert [stage['stage'] for stage in reported_stages] == [
        'Saving uploaded file',
        'Parsing document pages',
        'Parsed 1 page(s)',
        'Splitting pages into searchable chunks',
        'Created 1 chunk(s)',
        'Generating embeddings for 1 chunk(s)',
        'Writing chunks to the searchable index',
    ]


@pytest.mark.parametrize(
    ('page_types', 'visual_result', 'ocr_text', 'expected_status', 'visual_warning'),
    [
        ('scan', None, 'OCR extracted searchable text from the scanned page successfully.', 200, None),
        ('scan', 'error', '', 422, 'Visual ingest failed for page(s): 1.'),
        ('scan', 1, '', 200, None),
        ('text-and-blank', None, '', 200, None),
        ('blank', None, '', 422, None),
    ],
)
def test_ingest_routes_pdf_by_per_page_decision(
    monkeypatch, page_types, visual_result, ocr_text, expected_status, visual_warning,
):
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', 'test-service-key-12345678901234567890')
    monkeypatch.delenv('PDF_SCANNED_PAGE_RATIO_THRESHOLD', raising=False)
    with pymupdf.open() as doc:
        page = doc.new_page()
        if page_types == 'scan':
            pixmap = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 100, 100))
            pixmap.clear_with(128)
            page.insert_image(pymupdf.Rect(10, 10, 90, 90), pixmap=pixmap)
        elif page_types == 'text-and-blank':
            page.insert_text((72, 100), 'A normal PDF page with enough searchable text to use the native layer.')
            doc.new_page()
        upload_bytes = doc.tobytes()
    visual_calls = []

    class FakeVisualResponse:
        def raise_for_status(self):
            if visual_result == 'error':
                raise main.httpx.ReadTimeout('Visual service timed out')

        def json(self):
            return {'pages_upserted': visual_result}

    class FakeVisualClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            visual_calls.append((url, kwargs))
            return FakeVisualResponse()

    async def fake_report_progress(*args, **kwargs):
        return None

    monkeypatch.setattr(
        pdf_parser, 'try_ocr_page', lambda *args, **kwargs: ocr_text,
    )
    monkeypatch.setattr(main.httpx, 'AsyncClient', lambda **kwargs: FakeVisualClient())
    monkeypatch.setattr(main, 'report_progress', fake_report_progress)
    monkeypatch.setattr(main, 'report_progress_sync', lambda *args, **kwargs: None)
    monkeypatch.setattr(
        'embeddings.service.embed_and_upsert',
        lambda *args, **kwargs: 1,
    )

    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin",'
                '"allowed_role_ids":["role-admin"]}'
            ),
            'document_id': '8c91ea18-102d-4d4a-ad80-f2c71af8d84c',
            'token': 'test-token',
        },
        files={'file': ('scan.pdf', upload_bytes, 'application/pdf')},
        headers={'x-ekip-service-key': 'test-service-key-12345678901234567890'},
    )

    assert response.status_code == expected_status
    assert len(visual_calls) == int(visual_result is not None)
    if visual_result is not None:
        url, request = visual_calls[0]
        assert url.endswith('/visual/ingest')
        assert request['files']['file'][1] == upload_bytes
    if expected_status == 200:
        expected_chunks = 1 if ocr_text or page_types == 'text-and-blank' else 0
        assert response.json()['chunk_count'] == expected_chunks
    if visual_warning:
        field = 'warning' if expected_status == 200 else 'detail'
        assert response.json()[field].startswith(visual_warning)


def test_mixed_pdf_indexes_only_visual_pages_and_records_each_route(monkeypatch):
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', 'test-service-key-12345678901234567890')
    with pymupdf.open() as doc:
        scanned = doc.new_page()
        scanned.insert_image(
            pymupdf.Rect(10, 10, 90, 90),
            pixmap=pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 100, 100)),
        )
        text_page = doc.new_page()
        text_page.insert_text((72, 100), 'This page has a full searchable text layer with at least fifty characters.')
        sparse = doc.new_page()
        sparse.insert_text((72, 100), 'Tiny')
        sparse.insert_image(
            pymupdf.Rect(10, 10, 90, 90),
            pixmap=pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 100, 100)),
        )
        upload_bytes = doc.tobytes()

    visual_requests = []

    class FakeVisualResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {'pages_upserted': 1, 'indexed_pages': [3], 'failed_pages': []}

    class FakeVisualClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            visual_requests.append((url, kwargs))
            return FakeVisualResponse()

    monkeypatch.setattr(
        pdf_parser,
        'try_ocr_page',
        lambda _path, page_num, doc=None: 'OCR recovered enough searchable text from the scanned page.' if page_num == 1 else '',
    )
    monkeypatch.setattr(main.httpx, 'AsyncClient', lambda **kwargs: FakeVisualClient())
    async def no_progress(*args, **kwargs):
        return None
    monkeypatch.setattr(main, 'report_progress', no_progress)
    monkeypatch.setattr(main, 'report_progress_sync', lambda *args, **kwargs: None)
    monkeypatch.setattr('embeddings.service.embed_and_upsert', lambda *args, **kwargs: 1)

    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin",'
                '"allowed_role_ids":["role-admin"]}'
            ),
            'document_id': '8c91ea18-102d-4d4a-ad80-f2c71af8d84c',
            'token': 'test-token',
        },
        files={'file': ('mixed.pdf', upload_bytes, 'application/pdf')},
        headers={'x-ekip-service-key': 'test-service-key-12345678901234567890'},
    )

    assert response.status_code == 200, response.text
    assert visual_requests[0][1]['data']['page_nums'] == '3'
    assert response.json()['page_routing'] == [
        {'page_num': 1, 'route': 'ocr', 'status': 'searchable'},
        {'page_num': 2, 'route': 'text', 'status': 'searchable'},
        {
            'page_num': 3,
            'route': 'visual',
            'status': 'indexed',
            'warning': 'OCR found no usable text; visual indexing selected.',
        },
    ]
    assert 'Page routing: 1=ocr/searchable; 2=text/searchable; 3=visual/indexed' in response.json()['warning']


@pytest.mark.parametrize(
    ('page_count', 'seconds_per_page', 'min_timeout', 'cap', 'expected_timeout'),
    [
        (1, None, None, None, 120),
        (50, None, None, None, 500),
        (75, None, None, None, 600),
        (5, '4.5', None, '20', 20),
        (1, '10', '75', '600', 75),
    ],
)
def test_ingest_scanned_pdf_scales_visual_timeout(
    monkeypatch, page_count, seconds_per_page, min_timeout, cap, expected_timeout,
):
    service_key = 'test-service-key-12345678901234567890'
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', service_key)
    monkeypatch.delenv('PDF_SCANNED_PAGE_RATIO_THRESHOLD', raising=False)
    if seconds_per_page is None:
        monkeypatch.delenv('VISUAL_INGEST_SECONDS_PER_PAGE', raising=False)
        monkeypatch.delenv('VISUAL_INGEST_TIMEOUT', raising=False)
    else:
        monkeypatch.setenv('VISUAL_INGEST_SECONDS_PER_PAGE', seconds_per_page)
        monkeypatch.setenv('VISUAL_INGEST_TIMEOUT', cap)
    if min_timeout is None:
        monkeypatch.delenv('VISUAL_INGEST_MIN_TIMEOUT', raising=False)
    else:
        monkeypatch.setenv('VISUAL_INGEST_MIN_TIMEOUT', min_timeout)

    with pymupdf.open() as pdf:
        image = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 48, 48))
        image.clear_with(80)
        for _ in range(page_count):
            page = pdf.new_page()
            page.insert_image(pymupdf.Rect(72, 72, 120, 120), pixmap=image)
        upload_bytes = pdf.tobytes()

    async def skip_progress(*args, **kwargs):
        pass

    visual_timeouts = []

    async def visual_ingest(request):
        assert request.url.path == '/visual/ingest'
        visual_timeouts.append(request.extensions['timeout']['read'])
        return main.httpx.Response(200, json={'pages_upserted': page_count})

    real_async_client = main.httpx.AsyncClient
    monkeypatch.setattr(
        main.httpx, 'AsyncClient',
        lambda **kwargs: real_async_client(transport=main.httpx.MockTransport(visual_ingest), **kwargs),
    )
    monkeypatch.setattr(main, 'report_progress', skip_progress)
    monkeypatch.setattr(pdf_parser, 'try_ocr_page', lambda *args, **kwargs: '')
    monkeypatch.setattr('embeddings.service.embed_and_upsert', lambda *args, **kwargs: 0)

    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin"}'
            ),
            'document_id': '8c91ea18-102d-4d4a-ad80-f2c71af8d84c',
            'token': 'test-token',
        },
        files={'file': ('scan.pdf', upload_bytes, 'application/pdf')},
        headers={'x-ekip-service-key': service_key},
    )

    assert response.status_code == 200
    assert response.json()['status'] == 'Indexed'
    assert response.json()['chunk_count'] == 0
    assert visual_timeouts == [expected_timeout]


def test_ingest_rejects_empty_content_when_visual_index_is_unavailable(monkeypatch):
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', 'test-service-key-12345678901234567890')

    def empty_document(file_path, filename):
        from ingestion.schema import FileType

        return SimpleNamespace(
            filename=filename,
            file_type=FileType.TXT,
            pages=[],
            is_scanned_or_empty=True,
            warning='File is empty.',
        )

    async def fake_report_progress(*args, **kwargs):
        return None

    monkeypatch.setattr(
        main,
        'ingest_document',
        empty_document,
    )
    monkeypatch.setattr(main, 'report_progress', fake_report_progress)
    monkeypatch.setattr(main, 'chunk_document', lambda result, document_id, **kwargs: [])

    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin",'
                '"allowed_role_ids":["role-admin"]}'
            ),
            'document_id': '8c91ea18-102d-4d4a-ad80-f2c71af8d84c',
            'token': 'test-token',
        },
        files={'file': ('empty.txt', b'', 'text/plain')},
        headers={'x-ekip-service-key': 'test-service-key-12345678901234567890'},
    )

    assert response.status_code == 422
    assert response.json()['detail'] == 'File is empty.'


@pytest.mark.parametrize("time_out_second_batch", [False, True])
def test_ingest_large_document_upserts_in_batches(monkeypatch, time_out_second_batch, stub_sparse_index):
    service_key = 'test-service-key-12345678901234567890'
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', service_key)
    monkeypatch.setattr(main, 'CHUNKING_STRATEGY', 'sliding')

    async def fake_report_progress(*args, **kwargs):
        pass

    monkeypatch.setattr(main, 'report_progress', fake_report_progress)
    monkeypatch.setattr(main, 'report_progress_sync', lambda *args, **kwargs: None)

    client = QdrantClient(':memory:')
    monkeypatch.setattr(qdrant_client, '_client', client)
    monkeypatch.setattr(qdrant_client, '_write_client', client)
    monkeypatch.setattr(qdrant_client, 'QDRANT_MAX_RETRIES', 1)
    monkeypatch.setattr(
        embeddings_service, 'embed_texts',
        lambda texts: [[1.0] * qdrant_client.VECTOR_SIZE for _ in texts],
    )
    upsert = client.upsert
    batch_sizes = []

    def upsert_with_timeout(collection_name, points):
        batch_sizes.append(len(points))
        if len(points) > 128:
            raise TimeoutError('Too many points in a single upsert')
        result = upsert(collection_name=collection_name, points=points)
        if time_out_second_batch and points[0].payload['chunk_index'] == 128:
            raise TimeoutError('Second batch timed out')
        return result

    monkeypatch.setattr(client, 'upsert', upsert_with_timeout)
    word_count = DEFAULT_CHUNK_SIZE_WORDS + 256 * (DEFAULT_CHUNK_SIZE_WORDS - DEFAULT_OVERLAP_WORDS)
    document_id = '8c91ea18-102d-4d4a-ad80-f2c71af8d84c'
    response = TestClient(main.app).post(
        '/ingest',
        data={
            'rbac': (
                '{"org_id":"org-1","workspace_id":"workspace-1",'
                '"department_id":"department-1","role_id":"role-admin",'
                '"allowed_role_ids":["role-admin"]}'
            ),
            'document_id': document_id,
            'token': 'test-token',
        },
        files={'file': ('large.txt', b'word ' * word_count, 'text/plain')},
        headers={'x-ekip-service-key': service_key},
    )

    if time_out_second_batch:
        assert batch_sizes == [128, 128, 128]
        assert response.status_code == 500
        assert response.json() == {'detail': 'Document indexing failed'}
        assert client.count(qdrant_client.COLLECTION_NAME, exact=True).count == 0
    else:
        assert batch_sizes == [128, 128, 1]
        assert response.status_code == 200
        assert response.json()['chunk_count'] == 257
        points, next_offset = client.scroll(qdrant_client.COLLECTION_NAME, limit=257)
        assert next_offset is None
        assert sorted(point.payload['chunk_index'] for point in points) == list(range(257))
        assert all(point.payload['document_id'] == document_id for point in points)
