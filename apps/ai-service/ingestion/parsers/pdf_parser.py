"""
PDF parser using PyMuPDF (pymupdf).
Extracts text per page and flags documents that are likely scanned
(image-only, no real text layer) so they don't silently produce empty chunks.
"""

import os
import logging
import re
from collections import defaultdict

import pymupdf  # PyMuPDF
import numpy as np
from ..schema import ExtractedTable, IngestResult, IngestionLimitExceeded, PageContent, FileType

# A page with fewer native text characters may be a scan.
SCANNED_DOC_CHAR_THRESHOLD = 50
logger = logging.getLogger(__name__)
MARGIN_REPEAT_RATIO = 0.40
MARGIN_HEIGHT_RATIO = 0.08
DEFAULT_MAX_PDF_PAGES = 500
DEFAULT_MAX_PDF_RENDER_PIXELS = 25_000_000
OCR_RENDER_DPI = 200
DOCUMENT_VERSION = re.compile(r"(?<![a-z0-9])(?:version|rev|v)\s*[._-]?\s*(\d+(?:\.\d+)*)(?![a-z0-9])", re.I)


def _positive_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer")
    return value


def check_pdf_render_pixels(page, dpi: int, max_pixels: int | None = None) -> None:
    limit = _positive_int_env("MAX_PDF_RENDER_PIXELS", DEFAULT_MAX_PDF_RENDER_PIXELS) if max_pixels is None else max_pixels
    scale = dpi / 72.0
    width = int(page.rect.width * scale) + 1
    height = int(page.rect.height * scale) + 1
    if width * height > limit:
        raise IngestionLimitExceeded(
            f"PDF page renders to {width}x{height} ({width * height:,} pixels), "
            f"exceeding the {limit:,} pixel limit (MAX_PDF_RENDER_PIXELS)."
        )


def _repeating_margin_regions(doc) -> dict[int, list[tuple[float, float, float, float]]]:
    """Find repeated top/bottom text blocks and return their page-local boxes."""
    occurrences: dict[str, set[int]] = defaultdict(set)
    blocks_by_page: dict[int, list[tuple[str, tuple[float, float, float, float]]]] = {}
    for page_index, page in enumerate(doc):
        page_blocks = []
        margin_height = page.cropbox.height * MARGIN_HEIGHT_RATIO
        try:
            blocks = page.get_text("blocks")
        except (RuntimeError, ValueError):
            # Let per-page extraction select the OCR or visual fallback.
            continue
        for block in blocks:
            if len(block) < 5 or not isinstance(block[4], str):
                continue
            x0, y0, x1, y1, raw_text = block[:5]
            text = " ".join(raw_text.split())
            if not text or not (y0 < margin_height or y1 > page.cropbox.height - margin_height):
                continue
            normalized = re.sub(r"\d+", "#", text.casefold())
            normalized = re.sub(r"\s+", " ", normalized).strip()
            occurrences[normalized].add(page_index)
            page_blocks.append((normalized, (x0, y0, x1, y1)))
        blocks_by_page[page_index] = page_blocks

    repeating = {text for text, pages in occurrences.items()
                 if len(pages) >= max(2, len(doc) * MARGIN_REPEAT_RATIO)}
    return {
        page_index: [bbox for text, bbox in blocks if text in repeating]
        for page_index, blocks in blocks_by_page.items()
    }


# ── EasyOCR fallback (lazy singleton) ────────────────────────────────────────
# easyocr.Reader loads ~100MB of detection + recognition model weights, so it
# is created once and reused across pages rather than re-instantiated per page.
_ocr_reader = None


def _get_ocr_reader(gpu: bool | None = None):
    """Lazy-load a single EasyOCR reader, reusing it across calls."""
    global _ocr_reader
    if _ocr_reader is None:
        import easyocr
        gpu = False if gpu is None else gpu
        _ocr_reader = easyocr.Reader(
            ["en"], gpu=gpu, verbose=False,
            **({"download_enabled": False} if os.getenv("EKIP_OFFLINE") == "1" else {}),
        )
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
    check_pdf_render_pixels(page, OCR_RENDER_DPI)
    pix = page.get_pixmap(dpi=OCR_RENDER_DPI)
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


def _normalized_box(page, raw_box):
    rect = pymupdf.Rect(raw_box) * page.rotation_matrix
    return [round(max(0.0, min(1.0, coord / size)), 5)
            for coord, size in zip(rect, (page.rect.width, page.rect.height) * 2)]


def _visible_page_text(page, excluded_regions=(), boxes=None) -> tuple[str, bool]:
    text = page.get_text("text").strip()
    if not text:
        return text, False

    hidden, visible = set(), set()
    for span in page.get_texttrace():
        glyphs = hidden if span["type"] == 3 or span["opacity"] == 0 else visible
        glyphs.update((round(x, 2), round(y, 2), code) for code, _, (x, y), _ in span["chars"])
    invisible = hidden - visible
    if not invisible and not excluded_regions and boxes is None:
        return text, False

    # Match native text to the paint trace by glyph and origin. Keep glyphs
    # painted at an overlapping position and avoid processing embedded images.
    flags = pymupdf.TEXTFLAGS_RAWDICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    regions = [pymupdf.Rect(region) for region in excluded_regions]
    lines = []
    for block in page.get_text("rawdict", flags=flags)["blocks"]:
        for line in block.get("lines", []):
            kept = []
            word_box = None
            for span in line["spans"]:
                for glyph in span["chars"]:
                    char = glyph["c"]
                    x, y = glyph["origin"]
                    point = pymupdf.Point(x, y)
                    in_excluded_region = any(region.contains(point) for region in regions)
                    is_invisible = len(char) == 1 and (round(x, 2), round(y, 2), ord(char)) in invisible
                    if not in_excluded_region and not is_invisible:
                        kept.append(char)
                        if boxes is not None:
                            if char.isspace():
                                if word_box is not None:
                                    boxes.append(_normalized_box(page, word_box))
                                    word_box = None
                            elif word_box is None:
                                word_box = pymupdf.Rect(glyph["bbox"])
                            else:
                                word_box.include_rect(glyph["bbox"])
            if word_box is not None:
                boxes.append(_normalized_box(page, word_box))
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
                    normalized_bbox=_normalized_box(page, table.bbox),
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
        max_pages = _positive_int_env("MAX_PDF_PAGES", DEFAULT_MAX_PDF_PAGES)
        if len(doc) > max_pages:
            raise IngestionLimitExceeded(
                f"PDF has {len(doc)} pages, exceeding the {max_pages} page limit (MAX_PDF_PAGES)."
            )
        try:
            raw_first_page = _visible_page_text(doc[0])[0] if len(doc) else ""
        except Exception:
            raw_first_page = ""
        version_match = DOCUMENT_VERSION.search(filename) or DOCUMENT_VERSION.search(raw_first_page[:2500])
        document_version = version_match.group(1) if version_match else None
        if document_version:
            parts = document_version.split(".")
            while len(parts) > 1 and parts[-1] == "0":
                parts.pop()
            document_version = ".".join(parts)
        repeating_regions = _repeating_margin_regions(doc)
        for page_num, page in enumerate(doc, start=1):
            routing_method = "text"
            routing_warning = None
            tables = []
            margin_regions = repeating_regions.get(page_num - 1, [])
            word_boxes = []
            try:
                visible_text, hidden_on_page = _visible_page_text(page, margin_regions, word_boxes)
                tables = _extract_tables(page, page_num, visible_text)
                text = visible_text
                if tables:
                    word_boxes.clear()
                    excluded = [*margin_regions, *(table.bbox for table in tables)]
                    text = _visible_page_text(page, excluded, word_boxes)[0]
                    for table in tables:
                        word_boxes.extend([table.normalized_bbox] * len(table.markdown.split()))
                hidden_text |= hidden_on_page
                has_page_content = bool(page.get_bboxlog())
                if tables:
                    table_text = "\n\n".join(table.markdown for table in tables)
                    text = "\n\n".join(part for part in (text, table_text) if part)
            except Exception as error:
                logger.warning("PDF extraction failed page=%d error=%s", page_num, type(error).__name__)
                text = ""
                tables = []
                has_page_content = True
                routing_method = "visual"
                routing_warning = "Page text extraction failed; visual indexing selected."

            if not word_boxes or len(word_boxes) != len(text.split()):
                word_boxes = None
            if len(text.strip()) < SCANNED_DOC_CHAR_THRESHOLD and not tables:
                if has_page_content:
                    scanned_page_count += 1
                    # OCR sparse pages before routing unresolved content to ColPali.
                    check_pdf_render_pixels(page, OCR_RENDER_DPI)
                    try:
                        ocr_text = try_ocr_page(file_path, page_num, doc=doc)
                    except Exception:
                        ocr_text = ""
                    if len(ocr_text.strip()) >= SCANNED_DOC_CHAR_THRESHOLD:
                        word_boxes = None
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
    has_usable_text = any(page.text.strip() for page in pages)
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
        document_version=document_version,
        is_scanned_or_empty=not has_usable_text,
        has_scanned_pages=has_scanned_pages,
        has_visual_pages=any(page.routing_method == "visual" for page in pages),
        warning=warning,
    )
