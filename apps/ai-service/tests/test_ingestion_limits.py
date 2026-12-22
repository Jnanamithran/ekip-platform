import uuid
from unittest.mock import patch

import openpyxl
import pymupdf
import pytest
from fastapi.testclient import TestClient

from ingestion.parsers.pdf_parser import check_pdf_render_pixels, parse_pdf
from ingestion.parsers.xlsx_parser import parse_xlsx
import main


def _make_pdf(path, pages=1, width=200, height=200, text="Hello world " * 10):
    doc = pymupdf.open()
    for _ in range(pages):
        page = doc.new_page(width=width, height=height)
        if text:
            page.insert_text((20, 40), text)
    doc.save(str(path))
    doc.close()


def _make_xlsx(path, rows=2, cols=2):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data"
    for r in range(1, rows + 1):
        for c in range(1, cols + 1):
            ws.cell(row=r, column=c, value=f"v{r}_{c}")
    wb.save(str(path))


def test_pdf_page_limit_allows_under_and_rejects_over(tmp_path, monkeypatch):
    pdf_path = tmp_path / "three.pdf"
    _make_pdf(pdf_path, pages=3)

    monkeypatch.setenv("MAX_PDF_PAGES", "3")
    result = parse_pdf(str(pdf_path), "three.pdf")
    assert len(result.pages) == 3

    monkeypatch.setenv("MAX_PDF_PAGES", "2")
    with pytest.raises(ValueError, match="MAX_PDF_PAGES"):
        parse_pdf(str(pdf_path), "three.pdf")


def test_pdf_render_pixels_limit_allows_under_and_rejects_over():
    doc = pymupdf.open()
    page = doc.new_page(width=72, height=72)
    try:
        # At 200 DPI, 72x72 pt -> (200+1)*(200+1) = 40,401 pixels
        check_pdf_render_pixels(page, 200, max_pixels=40_401)
        with pytest.raises(ValueError, match="MAX_PDF_RENDER_PIXELS"):
            check_pdf_render_pixels(page, 200, max_pixels=40_400)
    finally:
        doc.close()


def test_xlsx_cell_limit_allows_under_and_rejects_over(tmp_path, monkeypatch):
    xlsx_path = tmp_path / "grid.xlsx"
    _make_xlsx(xlsx_path, rows=3, cols=2)  # 6 cells

    monkeypatch.setenv("MAX_XLSX_CELLS", "6")
    result = parse_xlsx(str(xlsx_path), "grid.xlsx")
    assert len(result.pages) == 2

    monkeypatch.setenv("MAX_XLSX_CELLS", "5")
    with pytest.raises(ValueError, match="MAX_XLSX_CELLS"):
        parse_xlsx(str(xlsx_path), "grid.xlsx")


def test_xlsx_uncompressed_size_limit_allows_under_and_rejects_over(tmp_path, monkeypatch):
    from zipfile import ZipFile

    xlsx_path = tmp_path / "size.xlsx"
    _make_xlsx(xlsx_path, rows=2, cols=2)
    with ZipFile(xlsx_path) as zf:
        total = sum(info.file_size for info in zf.infolist())

    monkeypatch.setenv("MAX_XLSX_UNCOMPRESSED_BYTES", str(total))
    result = parse_xlsx(str(xlsx_path), "size.xlsx")
    assert len(result.pages) == 1

    monkeypatch.setenv("MAX_XLSX_UNCOMPRESSED_BYTES", str(total - 1))
    with pytest.raises(ValueError, match="MAX_XLSX_UNCOMPRESSED_BYTES"):
        parse_xlsx(str(xlsx_path), "size.xlsx")


def test_ingest_file_size_limit_rejects_over_with_413(monkeypatch):
    monkeypatch.setenv("MAX_INGEST_FILE_BYTES", "10")
    client = TestClient(main.app)
    app_deps = main.app.dependency_overrides
    app_deps[main.require_backend_service_key] = lambda: None
    try:
        rbac = '{"org_id":"o","workspace_id":"w","department_id":"d","role_id":"r","user_id":"u"}'
        with patch.object(main, "report_progress", return_value=None):
            res = client.post(
                "/ingest",
                data={"rbac": rbac, "document_id": str(uuid.uuid4())},
                files={"file": ("big.txt", b"x" * 11, "text/plain")},
            )
        assert res.status_code == 413
        assert "MAX_INGEST_FILE_BYTES" in res.json()["detail"]
    finally:
        app_deps.pop(main.require_backend_service_key, None)


def test_docx_uncompressed_size_limit_allows_under_and_rejects_over(tmp_path, monkeypatch):
    from zipfile import ZipFile
    from docx import Document
    from ingestion.parsers.docx_parser import parse_docx
    from ingestion.schema import IngestionLimitExceeded

    docx_path = tmp_path / "sample.docx"
    doc = Document()
    doc.add_paragraph("Hello world from DOCX limit test.")
    doc.save(str(docx_path))

    with ZipFile(docx_path) as zf:
        total = sum(info.file_size for info in zf.infolist())

    monkeypatch.setenv("MAX_DOCX_UNCOMPRESSED_BYTES", str(total))
    result = parse_docx(str(docx_path), "sample.docx")
    assert len(result.pages) == 1

    monkeypatch.setenv("MAX_DOCX_UNCOMPRESSED_BYTES", str(total - 1))
    with pytest.raises(IngestionLimitExceeded, match="MAX_DOCX_UNCOMPRESSED_BYTES"):
        parse_docx(str(docx_path), "sample.docx")


def test_csv_row_and_cell_limits_allow_under_and_reject_over(tmp_path, monkeypatch):
    from ingestion.parsers.csv_parser import parse_csv
    from ingestion.schema import IngestionLimitExceeded

    csv_path = tmp_path / "sample.csv"
    csv_path.write_text("a,b\n1,2\n3,4\n", encoding="utf-8")  # 3 rows, 6 cells

    monkeypatch.setenv("MAX_CSV_ROWS", "3")
    monkeypatch.setenv("MAX_CSV_CELLS", "6")
    result = parse_csv(str(csv_path), "sample.csv")
    assert len(result.pages) == 2

    monkeypatch.setenv("MAX_CSV_ROWS", "2")
    with pytest.raises(IngestionLimitExceeded, match="MAX_CSV_ROWS"):
        parse_csv(str(csv_path), "sample.csv")

    monkeypatch.setenv("MAX_CSV_ROWS", "10")
    monkeypatch.setenv("MAX_CSV_CELLS", "5")
    with pytest.raises(IngestionLimitExceeded, match="MAX_CSV_CELLS"):
        parse_csv(str(csv_path), "sample.csv")


def test_preview_pdf_page_image_enforces_pixel_limit(tmp_path, monkeypatch):
    pdf_path = tmp_path / "page.pdf"
    _make_pdf(pdf_path, pages=1, width=72, height=72, text="hi")
    pdf_bytes = pdf_path.read_bytes()

    # At 144 DPI, 72x72 pt -> (144+1)*(144+1) = 21,025 pixels
    client = TestClient(main.app)
    app_deps = main.app.dependency_overrides
    app_deps[main.require_backend_service_key] = lambda: None
    try:
        monkeypatch.setenv("MAX_PDF_RENDER_PIXELS", "21025")
        ok = client.post(
            "/preview/pdf-page-image",
            data={"page_num": "1"},
            files={"file": ("page.pdf", pdf_bytes, "application/pdf")},
        )
        assert ok.status_code == 200

        monkeypatch.setenv("MAX_PDF_RENDER_PIXELS", "21024")
        over = client.post(
            "/preview/pdf-page-image",
            data={"page_num": "1"},
            files={"file": ("page.pdf", pdf_bytes, "application/pdf")},
        )
        assert over.status_code == 413
        assert "MAX_PDF_RENDER_PIXELS" in over.json()["detail"]
    finally:
        app_deps.pop(main.require_backend_service_key, None)


def test_ingest_non_limit_value_error_still_returns_500(monkeypatch):
    client = TestClient(main.app)
    app_deps = main.app.dependency_overrides
    app_deps[main.require_backend_service_key] = lambda: None
    try:
        rbac = '{"org_id":"o","workspace_id":"w","department_id":"d","role_id":"r","user_id":"u"}'
        with (
            patch.object(main, "report_progress", return_value=None),
            patch.object(main, "ingest_document", side_effect=ValueError("corrupt file")),
        ):
            res = client.post(
                "/ingest",
                data={"rbac": rbac, "document_id": str(uuid.uuid4())},
                files={"file": ("bad.txt", b"hello", "text/plain")},
            )
        assert res.status_code == 500
    finally:
        app_deps.pop(main.require_backend_service_key, None)
