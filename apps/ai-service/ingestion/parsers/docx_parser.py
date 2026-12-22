"""
DOCX parser using python-docx.
Groups paragraphs into pseudo-pages since .docx has no native page concept
(page breaks depend on rendering, not stored layout).
We batch every N paragraphs into one PageContent unit — keeps chunking
input consistent with PDF's page-based structure.
"""

import os
from zipfile import ZipFile

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from ..schema import IngestResult, IngestionLimitExceeded, PageContent, FileType

PARAGRAPHS_PER_BLOCK = 15  # tune based on avg paragraph length
DEFAULT_MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024


def _check_docx_limits(file_path: str) -> None:
    raw = os.getenv("MAX_DOCX_UNCOMPRESSED_BYTES")
    max_bytes = int(raw) if raw and raw.strip() else DEFAULT_MAX_DOCX_UNCOMPRESSED_BYTES
    if max_bytes <= 0:
        raise ValueError("MAX_DOCX_UNCOMPRESSED_BYTES must be a positive integer")
    with ZipFile(file_path) as archive:
        uncompressed = sum(info.file_size for info in archive.infolist())
    if uncompressed > max_bytes:
        raise IngestionLimitExceeded(
            f"DOCX uncompressed size ({uncompressed:,} bytes) exceeds the "
            f"{max_bytes:,} byte limit (MAX_DOCX_UNCOMPRESSED_BYTES)."
        )


def _style_hidden(style) -> bool | None:
    seen = set()
    while style is not None and style.style_id not in seen:
        seen.add(style.style_id)
        if style.font.hidden is not None:
            return style.font.hidden
        style = style.base_style
    return None


def parse_docx(file_path: str, filename: str) -> IngestResult:
    _check_docx_limits(file_path)
    doc = Document(file_path)
    defaults = doc.styles.element.xpath("./w:docDefaults/w:rPrDefault/w:rPr/w:vanish")
    default_hidden = bool(defaults) and defaults[0].get(qn("w:val"), "true") not in {"0", "false", "off"}
    hidden_text = False

    def visible_paragraph(paragraph):
        nonlocal hidden_text
        styles_hidden = _style_hidden(paragraph.style)
        parts = []
        for element in paragraph.iter_inner_content():
            runs = [element] if isinstance(element, Run) else element.runs
            for run in runs:
                hidden = run.font.hidden
                if hidden is None:
                    hidden = _style_hidden(run.style)
                if hidden is None:
                    hidden = styles_hidden if styles_hidden is not None else default_hidden
                if hidden:
                    hidden_text |= bool(run.text.strip())
                else:
                    parts.append(run.text)
        return "".join(parts)

    # Keep tables between paragraphs in source order so section context stays valid.
    content = []
    for element in doc.iter_inner_content():
        if isinstance(element, Paragraph):
            if text := visible_paragraph(element).strip():
                content.append(text)
        elif isinstance(element, Table):
            for row in element.rows:
                cells = ["\n".join(visible_paragraph(p) for p in cell.paragraphs).strip() for cell in row.cells]
                if row_text := " | ".join(filter(None, cells)):
                    content.append(row_text)

    pages = []
    for i in range(0, len(content), PARAGRAPHS_PER_BLOCK):
        block = content[i : i + PARAGRAPHS_PER_BLOCK]
        block_text = "\n".join(block)
        page_num = (i // PARAGRAPHS_PER_BLOCK) + 1
        pages.append(PageContent(page_num=page_num, text=block_text))

    is_empty = len(pages) == 0 or sum(p.char_count for p in pages) < 20
    warning = " ".join(filter(None, (
        "Document appears empty or unreadable." if is_empty else None,
        "Hidden Word text was omitted." if hidden_text else None,
    ))) or None

    return IngestResult(
        filename=filename,
        file_type=FileType.DOCX,
        pages=pages,
        is_scanned_or_empty=is_empty,
        warning=warning,
    )
