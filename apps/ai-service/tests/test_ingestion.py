"""Unit tests for the ingestion layer (Step 2).

Mocks nothing — ingestion is pure file parsing (PyMuPDF / python-docx /
openpyxl), but the blank-PDF test may trigger the EasyOCR fallback path.
That path swallows all exceptions and returns "", so this test runs fine
with or without easyocr installed.
"""

import sys
from pathlib import Path

SVC_DIR = Path(__file__).resolve().parents[1]
if str(SVC_DIR) not in sys.path:
    sys.path.insert(0, str(SVC_DIR))

import pytest  # noqa: E402

from ingestion import ingest_document, UnsupportedFileTypeError  # noqa: E402

def test_pdf_extracts_pages(tmp_path):
    import pymupdf

    path = tmp_path / "test.pdf"
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((72, 100), "This PDF contains a full sentence of readable text.")
        pdf.save(path)

    result = ingest_document(str(path), path.name)
    assert result.total_pages > 0
    assert result.file_type.value == "pdf"
    assert not result.is_scanned_or_empty


def test_scanned_pdf_flagged(tmp_path, monkeypatch):
    """A PDF with no text content should be flagged."""
    import pymupdf
    from ingestion.parsers import pdf_parser

    monkeypatch.setattr(pdf_parser, "try_ocr_page", lambda *args, **kwargs: "")

    doc = pymupdf.open()
    doc.new_page()  # blank page — no text
    pdf_path = str(tmp_path / "blank.pdf")
    doc.save(pdf_path)
    doc.close()
    result = ingest_document(pdf_path, "blank.pdf")
    assert result.is_scanned_or_empty is True


def test_unsupported_type_raises(tmp_path):
    exe_path = str(tmp_path / "test.exe")
    with open(exe_path, "wb") as f:
        f.write(b"fake binary data")
    with pytest.raises(UnsupportedFileTypeError):
        ingest_document(exe_path, "test.exe")


def test_magic_byte_mismatch_raises(tmp_path):
    """A .txt file renamed to .pdf should be rejected."""
    fake_pdf = str(tmp_path / "fake.pdf")
    with open(fake_pdf, "w") as f:
        f.write("I am not a PDF")
    with pytest.raises(UnsupportedFileTypeError):
        ingest_document(fake_pdf, "fake.pdf")
