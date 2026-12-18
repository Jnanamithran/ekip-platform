"""
PDF parser using PyMuPDF (pymupdf).
Extracts text per page and flags documents that are likely scanned
(image-only, no real text layer) so they don't silently produce empty chunks.
"""

import os
import logging
import re

import pymupdf  # PyMuPDF
import numpy as np
from ..schema import ExtractedTable, IngestResult, PageContent, FileType

# A page with fewer native text characters may be a scan.
SCANNED_DOC_CHAR_THRESHOLD = 20
logger = logging.getLogger(__name__)

# ── EasyOCR fallback (lazy singleton) ────────────────────────────────────────
# easyocr.Reader loads ~100MB of detection + recognition model weights, so it
# is created once and reused across pages rather than re-instantiated per page.
_ocr_reader = None


def _get_ocr_reader(gpu: bool | None = None):
    """Lazy-load a single EasyOCR reader, reusing it across calls."""
    global _ocr_reader
    if _ocr_reader is None:
        import easyocr
        # Auto-detect GPU; fall back to CPU when CUDA is unavailable.
        if gpu is None:
            try:
                import torch

                gpu = bool(torch.cuda.is_available())
            except Exception:
                gpu = False
        _ocr_reader = easyocr.Reader(["en"], gpu=gpu, verbose=False)
    return _ocr_reader


def _pixmap_to_rgb_array(pix) -> "np.ndarray":
    """
    Convert a PyMuPDF Pixmap into a contiguous HxWx3 uint8 RGB array.

    PyMuPDF pixmaps may be RGB (n=3), RGBA (n=4) or grayscale (n=1), so the
    channel count is inspected rather than assumed.
    """
    if pix.n == 4:  # RGBA -> drop alpha
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
            pix.height, pix.width, 4
        )
        return np.ascontiguousarray(arr[:, :, :3])
    if pix.n == 1:  # grayscale -> replicate to 3 channels
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
            pix.height, pix.width
        )
        return np.ascontiguousarray(np.stack([arr] * 3, axis=-1))
    # n == 3 -> already RGB
    return np.frombuffer(pix.samples, dtype=np.uint8).reshape(
        pix.height, pix.width, 3
    )


def _render_page_to_rgb(doc, page_num: int) -> "np.ndarray":
    """Render a single page of an open document to a HxWx3 uint8 RGB array."""
    page = doc[page_num - 1]
    pix = page.get_pixmap(dpi=200)
    return _pixmap_to_rgb_array(pix)


def try_ocr_page(pdf_path: str, page_num: int, doc=None) -> str:
    """
    Try EasyOCR on a single PDF page.
    Returns extracted text or empty string if OCR fails / is unavailable.

    `doc` may be an already-open PyMuPDF document; when supplied the file is
    not re-opened, which avoids repeated I/O across multi-page documents.
    """
    try:
        if doc is not None:
            arr = _render_page_to_rgb(doc, page_num)
        else:
            with pymupdf.open(pdf_path) as own_doc:
                arr = _render_page_to_rgb(own_doc, page_num)

        reader = _get_ocr_reader()
        results = reader.readtext(arr, detail=0)
        return " ".join(results)
    except Exception:
        return ""


def _visible_page_text(page, excluded_regions=()) -> tuple[str, bool]:
    text = page.get_text("text").strip()
    if not text:
        return text, False

    hidden, visible = set(), set()
    for span in page.get_texttrace():
        glyphs = hidden if span["type"] == 3 or span["opacity"] == 0 else visible
        glyphs.update((round(x, 2), round(y, 2), code) for code, _, (x, y), _ in span["chars"])
    invisible = hidden - visible
    if not invisible and not excluded_regions:
        return text, False

    # Match native text to the paint trace by glyph and origin. Keep glyphs
    # painted at an overlapping position and avoid processing embedded images.
    flags = pymupdf.TEXTFLAGS_RAWDICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    lines = []
    for block in page.get_text("rawdict", flags=flags)["blocks"]:
        for line in block.get("lines", []):
            kept = []
            for span in line["spans"]:
                for glyph in span["chars"]:
                    char = glyph["c"]
                    x, y = glyph["origin"]
                    point = pymupdf.Point(x, y)
                    in_excluded_region = any(pymupdf.Rect(region).contains(point) for region in excluded_regions)
                    is_invisible = len(char) == 1 and (round(x, 2), round(y, 2), ord(char)) in invisible
                    if not in_excluded_region and not is_invisible:
                        kept.append(char)
            if kept:
                lines.append("".join(kept))
    return "\n".join(lines).strip(), bool(invisible)


def _markdown_table(rows: list[list[str]]) -> str:
    normalized = [[cell.replace("|", "\\|").replace("\n", " ").strip() for cell in row] for row in rows]
    width = max((len(row) for row in normalized), default=0)
    if not width:
        return ""
    normalized = [row + [""] * (width - len(row)) for row in normalized]
    header = normalized[0]
    body = normalized[1:]
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join("---" for _ in header) + " |"]
    lines.extend("| " + " | ".join(row) + " |" for row in body)
    return "\n".join(lines)


def _extract_tables(page, page_num: int, visible_text: str) -> list[ExtractedTable]:
    try:
        finder = page.find_tables()
    except Exception as exc:
        logger.warning("Table detection failed on PDF page %s (%s)", page_num, type(exc).__name__)
        return []

    tables = []
    visible_tokens = set(re.findall(r"\w+", visible_text.casefold()))
    for table_index, table in enumerate(finder.tables, start=1):
        try:
            rows = [["" if cell is None else str(cell).strip() for cell in row] for row in table.extract()]
            # Table extraction reads the PDF text layer; omit cells containing glyphs
            # that the visible-text filter removed (for example, nonpainting text).
            rows = [
                [cell if all(token in visible_tokens for token in re.findall(r"\w+", cell.casefold())) else ""
                 for cell in row]
                for row in rows
            ]
            rows = [row for row in rows if any(cell for cell in row)]
            markdown = _markdown_table(rows)
            if rows and markdown:
                tables.append(ExtractedTable(
                    table_index=table_index,
                    rows=rows,
                    markdown=markdown,
                    bbox=[round(float(value), 2) for value in table.bbox],
                ))
        except Exception as exc:
            logger.warning("Table extraction failed on PDF page %s (%s)", page_num, type(exc).__name__)
    return tables


def parse_pdf(file_path: str, filename: str) -> IngestResult:
    scan_ratio_threshold = float(os.getenv("PDF_SCANNED_PAGE_RATIO_THRESHOLD", "0.30"))
    if not 0 <= scan_ratio_threshold <= 1:
        raise ValueError("PDF_SCANNED_PAGE_RATIO_THRESHOLD must be between 0 and 1")

    pages = []
    scanned_page_count = 0
    hidden_text = False

    doc = pymupdf.open(file_path)
    try:
        for page_num, page in enumerate(doc, start=1):
            routing_method = "text"
            routing_warning = None
            tables = []
            hidden_on_page = False
            try:
                visible_text, hidden_on_page = _visible_page_text(page)
                tables = _extract_tables(page, page_num, visible_text)
                text = (
                    _visible_page_text(page, [table.bbox for table in tables])[0]
                    if tables else visible_text
                )
                hidden_text |= hidden_on_page
                has_page_content = bool(page.get_bboxlog())
                if tables:
                    table_text = "\n\n".join(
                        f"Table {table.table_index} (page {page_num}, bbox: {', '.join(map(str, table.bbox))})\n{table.markdown}"
                        for table in tables
                    )
                    text = "\n\n".join(part for part in (text, table_text) if part)
            except Exception:
                text = ""
                tables = []
                has_page_content = True
                routing_method = "visual"
                routing_warning = "Page text extraction failed; visual indexing selected."

            word_boxes = None
            if page.rotation == 0 and not hidden_on_page and len(text) >= SCANNED_DOC_CHAR_THRESHOLD:
                words = page.get_text("words")
                rect = page.rect
                word_boxes = [
                    [
                        max(0.0, (word[0] - rect.x0) / rect.width),
                        max(0.0, (word[1] - rect.y0) / rect.height),
                        min(1.0, (word[2] - rect.x0) / rect.width),
                        min(1.0, (word[3] - rect.y0) / rect.height),
                    ]
                    for word in words
                ] or None
                if word_boxes and len(word_boxes) != len(text.split()):
                    word_boxes = None
            if len(text) < SCANNED_DOC_CHAR_THRESHOLD:
                if has_page_content:
                    scanned_page_count += 1
                    # OCR sparse pages before routing unresolved content to ColPali.
                    try:
                        ocr_text = try_ocr_page(file_path, page_num, doc=doc)
                    except Exception:
                        ocr_text = ""
                    if len(ocr_text) > SCANNED_DOC_CHAR_THRESHOLD:
                        text = ocr_text
                        routing_method = "ocr"
                        routing_warning = None
                    else:
                        routing_method = "visual"
                        routing_warning = "OCR found no usable text; visual indexing selected."
                else:
                    routing_warning = "No text or page drawing found; page has no searchable content."

            pages.append(PageContent(
                page_num=page_num,
                text=text,
                routing_method=routing_method,
                routing_warning=routing_warning,
                word_boxes=word_boxes,
                tables=tables,
            ))
    finally:
        doc.close()

    scanned_page_ratio = scanned_page_count / len(pages) if pages else 0
    has_scanned_pages = scanned_page_ratio > scan_ratio_threshold
    has_usable_text = any(page.char_count >= SCANNED_DOC_CHAR_THRESHOLD for page in pages)
    warning = None
    if not has_usable_text:
        warning = (
            "No usable text was extracted from this PDF after OCR."
            if scanned_page_count
            else "No searchable content was extracted from this PDF."
        )
    if hidden_text:
        warning = " ".join(filter(None, (warning, "Invisible PDF text was omitted.")))

    return IngestResult(
        filename=filename,
        file_type=FileType.PDF,
        pages=pages,
        is_scanned_or_empty=not has_usable_text,
        has_scanned_pages=has_scanned_pages,
        warning=warning,
    )
