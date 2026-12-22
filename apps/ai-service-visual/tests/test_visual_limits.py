import pymupdf
import pytest

from visual.colpali_embedder import RENDER_DPI, _render_document_page


def test_visual_render_pixel_limit_allows_under_and_rejects_over(monkeypatch):
    doc = pymupdf.open()
    doc.new_page(width=72, height=72)
    try:
        scale = RENDER_DPI / 72.0
        exact_pixels = (int(72 * scale) + 1) * (int(72 * scale) + 1)

        monkeypatch.setenv("MAX_PDF_RENDER_PIXELS", str(exact_pixels))
        img = _render_document_page(doc, 1)
        assert img.width > 0 and img.height > 0

        monkeypatch.setenv("MAX_PDF_RENDER_PIXELS", str(exact_pixels - 1))
        with pytest.raises(ValueError, match="MAX_PDF_RENDER_PIXELS"):
            _render_document_page(doc, 1)
    finally:
        doc.close()
