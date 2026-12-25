"""
Structured output contract for the ingestion layer.
Every parser (pdf, docx, xlsx, txt) must return an IngestResult,
regardless of internal implementation differences.
"""

from enum import Enum
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class IngestionLimitExceeded(ValueError):
    """Raised when an uploaded file exceeds a configured resource limit."""


class FileType(str, Enum):
    PDF = "pdf"
    DOCX = "docx"
    XLSX = "xlsx"
    CSV = "csv"
    TXT = "txt"
    PPTX = "pptx"
    MARKDOWN = "md"
    IMAGE = "image"


class ExtractedTable(BaseModel):
    """A table with cell values and its source-page bounding box."""
    table_index: int
    rows: List[List[str]]
    markdown: str
    bbox: List[float]
    normalized_bbox: Optional[List[float]] = None


class PageContent(BaseModel):
    """
    One 'unit' of extracted content.
    - PDF  -> one entry per page
    - DOCX -> one entry per N paragraphs (or whole doc, kept simple for now)
    - XLSX -> one entry per row, with the worksheet's Excel row number in page_num
      and the worksheet title in sheet_name
    - TXT  -> single entry, page_num = 1
    """
    page_num: int
    text: str
    char_count: int = 0
    sheet_name: Optional[str] = None
    cell_range: Optional[str] = None
    # PDF word rectangles normalized to page bounds: [x0, y0, x1, y1].
    word_boxes: Optional[List[List[float]]] = None
    routing_method: Literal["text", "ocr", "visual"] = "text"
    routing_warning: Optional[str] = None
    tables: List[ExtractedTable] = Field(default_factory=list)

    def model_post_init(self, __context) -> None:
        self.char_count = len(self.text)


class IngestResult(BaseModel):
    filename: str
    file_type: FileType
    pages: List[PageContent]
    document_version: Optional[str] = None
    total_pages: int = 0
    is_scanned_or_empty: bool = False   # flag for near-zero extractable text
    has_scanned_pages: bool = False     # PDF exceeds the scanned-page ratio threshold
    has_visual_pages: bool = False      # at least one page requires image-based retrieval
    warning: Optional[str] = None

    def model_post_init(self, __context) -> None:
        self.total_pages = len(self.pages)
