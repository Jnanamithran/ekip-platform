"""Create source-traceable child chunks and bounded parent context."""

from functools import lru_cache
from pathlib import Path
import re
from typing import List, TYPE_CHECKING
from uuid import NAMESPACE_URL, uuid5

from .schema import Chunk
from .sliding_window import sliding_window_chunks, DEFAULT_CHUNK_SIZE_WORDS, DEFAULT_OVERLAP_WORDS
from .structure import split_structure, text_parent_windows
from .tokens import token_windows, table_windows

DEFAULT_CHILD_SIZE_WORDS = 300  # approximately 350–450 English model tokens
DEFAULT_CHILD_OVERLAP_WORDS = 45  # approximately 60 tokens
DEFAULT_PARENT_SIZE_WORDS = 400
DEFAULT_PARENT_OVERLAP_WORDS = 40
DEFAULT_PARENT_TABLE_ROWS = 12
_VERSION_PATTERN = re.compile(r"(?<![a-z0-9])(?:version|rev|v)\s*[._-]?\s*(\d+(?:\.\d+)*)(?![a-z0-9])", re.I)


def _normalize_version(value: str) -> str:
    parts = value.split(".")
    while len(parts) > 1 and parts[-1] == "0":
        parts.pop()
    return ".".join(parts)


@lru_cache(maxsize=1024)
def _document_metadata(filename: str, first_page_text: str, declared_version: str | None = None) -> tuple[str, str | None]:
    stem = Path(filename).stem
    match = _VERSION_PATTERN.search(filename) or _VERSION_PATTERN.search(first_page_text[:2500])
    version = _normalize_version(declared_version) if declared_version else (
        _normalize_version(match.group(1)) if match else None
    )
    title = _VERSION_PATTERN.sub("", stem).strip(" _-.—")
    title = re.sub(r"[_-]+", " ", title).strip() or stem
    return title, version


if TYPE_CHECKING:
    from ingestion.schema import IngestResult, PageContent


def _parent_id(document_id: str, page_num: int, segment_index: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"{document_id}/parent/{page_num}/{segment_index}"))


def _with_title(title: str | None, text: str) -> str:
    return f"{title}\n{text}".strip() if title else text


def _word_box_metadata(page: "PageContent", text: str) -> tuple[list[float] | None, list[list[float]] | None]:
    words = page.text.split()
    boxes = page.word_boxes
    target = text.split()
    if not boxes or len(boxes) != len(words) or not target:
        return None, None
    for start in range(len(words) - len(target) + 1):
        if words[start : start + len(target)] == target:
            matched = boxes[start : start + len(target)]
            return [
                min(box[0] for box in matched), min(box[1] for box in matched),
                max(box[2] for box in matched), max(box[3] for box in matched),
            ], matched
    return None, None


def _make_chunk(
    ingest_result: "IngestResult",
    document_id: str,
    page_num: int,
    chunk_index: int,
    text: str,
    parent_id: str,
    parent_text: str,
    section_title: str | None,
    structure_type: str,
    sheet_name: str | None = None,
    cell_range: str | None = None,
    coordinates: list[float] | None = None,
    word_coordinates: list[list[float]] | None = None,
) -> Chunk:
    first_page_text = ingest_result.pages[0].text if ingest_result.pages else ""
    _, version = _document_metadata(
        ingest_result.filename, first_page_text, getattr(ingest_result, "document_version", None),
    )
    version_label = f"v{int(version.split('.')[0])}" if version else "Unversioned"
    section_label = section_title or "Unsectioned"
    retrieval_text = (
        f"[Doc: {ingest_result.filename} | Version: {version_label} | "
        f"Section: {section_label} | Page: {page_num}]\n{text}"
    )
    return Chunk(
        document_id=document_id,
        filename=ingest_result.filename,
        file_type=ingest_result.file_type.value,
        page_num=page_num,
        chunk_index=chunk_index,
        text=text,
        version=version,
        retrieval_text=retrieval_text,
        parent_id=parent_id,
        parent_text=parent_text,
        section_title=section_title,
        structure_type=structure_type,
        sheet_name=sheet_name,
        cell_range=cell_range,
        coordinates=coordinates,
        word_coordinates=word_coordinates,
    )


def _chunk_text_segment(
    ingest_result: "IngestResult",
    document_id: str,
    page: "PageContent",
    segment_index: int,
    title: str | None,
    text: str,
    first_chunk_index: int,
    child_size: int,
    child_overlap: int,
    parent_size: int,
    parent_overlap: int,
) -> list[Chunk]:
    result = []
    use_tokens = (child_size, child_overlap) == (DEFAULT_CHILD_SIZE_WORDS, DEFAULT_CHILD_OVERLAP_WORDS)
    if use_tokens:
        windows = enumerate(token_windows(text))
    else:
        windows = text_parent_windows(text, parent_size, parent_overlap)
    for parent_index, parent_body in windows:
        parent_key = f"{segment_index}/text/{parent_index}"
        parent_text = _with_title(title, parent_body)
        parent_id = _parent_id(document_id, page.page_num, parent_key)
        children = ([parent_body] if use_tokens
                    else sliding_window_chunks(parent_body, child_size, child_overlap))
        for child in children:
            coordinates, word_coordinates = _word_box_metadata(page, child)
            if title and word_coordinates:
                _, title_boxes = _word_box_metadata(page, title)
                word_coordinates = title_boxes + word_coordinates if title_boxes else None
            result.append(_make_chunk(
                ingest_result, document_id, page.page_num, first_chunk_index + len(result),
                _with_title(title, child), parent_id, parent_text, title, "text", page.sheet_name,
                getattr(page, "cell_range", None), coordinates, word_coordinates,
            ))
    return result


def _chunk_table_segment(
    ingest_result: "IngestResult",
    document_id: str,
    page: "PageContent",
    segment_index: int,
    title: str | None,
    rows: tuple[str, ...],
    first_chunk_index: int,
    child_size: int,
    child_overlap: int,
    parent_size: int,
) -> list[Chunk]:
    result = []
    source_table = next((table for table in page.tables if table.markdown == "\n".join(rows)), None)
    table_bbox = source_table.normalized_bbox if source_table else None
    for group_index, body in enumerate(table_windows(rows, 420 if child_size == DEFAULT_CHILD_SIZE_WORDS else child_size)):
        parent_id = _parent_id(document_id, page.page_num, f"{segment_index}/table/{group_index}")
        result.append(_make_chunk(
            ingest_result, document_id, page.page_num, first_chunk_index + len(result),
            body, parent_id, _with_title(title, body), title, "table", page.sheet_name,
            getattr(page, "cell_range", None), table_bbox, None,
        ))
    return result


def _chunk_structure_page(
    ingest_result: "IngestResult",
    document_id: str,
    page: "PageContent",
    *,
    child_size: int,
    child_overlap: int,
    parent_size: int,
    parent_overlap: int,
) -> list[Chunk]:
    result = []
    for segment_index, segment in enumerate(split_structure(page.text)):
        if segment.kind == "table":
            result.extend(_chunk_table_segment(
                ingest_result, document_id, page, segment_index, segment.title, segment.text,
                len(result), child_size, child_overlap, parent_size,
            ))
        else:
            result.extend(_chunk_text_segment(
                ingest_result, document_id, page, segment_index, segment.title, segment.text,
                len(result), child_size, child_overlap, parent_size, parent_overlap,
            ))
    return result


def _chunk_xlsx_tables(
    ingest_result: "IngestResult",
    document_id: str,
    *,
    child_size: int,
    child_overlap: int,
    parent_size: int,
) -> list[Chunk]:
    by_sheet: dict[str, list["PageContent"]] = {}
    for page in ingest_result.pages:
        by_sheet.setdefault(page.sheet_name or "", []).append(page)

    chunks = []
    for sheet_index, (sheet_name, pages) in enumerate(by_sheet.items()):
        parent_groups = []
        current_pages = []
        current_words = 0
        for page in pages:
            row_words = len(page.text.split())
            if current_pages and (
                len(current_pages) >= DEFAULT_PARENT_TABLE_ROWS or current_words + row_words > parent_size
            ):
                parent_groups.append(current_pages)
                current_pages = []
                current_words = 0
            current_pages.append(page)
            current_words += row_words
        if current_pages:
            parent_groups.append(current_pages)

        for parent_index, parent_pages in enumerate(parent_groups):
            parent_body = "\n".join(page.text for page in parent_pages)
            parent_id = _parent_id(document_id, parent_index, f"sheet/{sheet_index}/{sheet_name}")
            title = f"Sheet: {sheet_name}" if sheet_name else None
            for page in parent_pages:
                row_parts = sliding_window_chunks(page.text, child_size, child_overlap)
                for part_index, part in enumerate(row_parts):
                    chunks.append(_make_chunk(
                        ingest_result, document_id, page.page_num, part_index, part, parent_id,
                        _with_title(title, parent_body), title, "table", page.sheet_name,
                        getattr(page, "cell_range", None),
                    ))
    return chunks


def _chunk_sliding(
    ingest_result: "IngestResult",
    document_id: str,
    chunk_size: int,
    overlap: int,
) -> list[Chunk]:
    chunks = []
    for page in ingest_result.pages:
        for index, text in enumerate(sliding_window_chunks(page.text, chunk_size, overlap)):
            coordinates, word_coordinates = _word_box_metadata(page, text)
            chunks.append(_make_chunk(
                ingest_result, document_id, page.page_num, index, text,
                _parent_id(document_id, page.page_num, f"baseline/{index}"), "", None, "text",
                page.sheet_name, getattr(page, "cell_range", None), coordinates, word_coordinates,
            ))
    return chunks


def _assign_document_chunk_indices(chunks: list[Chunk]) -> list[Chunk]:
    for index, chunk in enumerate(chunks):
        chunk.chunk_index = index
    return chunks


def chunk_document(
    ingest_result: "IngestResult",
    document_id: str,
    chunk_size: int | None = None,
    overlap: int | None = None,
    *,
    strategy: str = "structure",
    child_size: int = DEFAULT_CHILD_SIZE_WORDS,
    child_overlap: int = DEFAULT_CHILD_OVERLAP_WORDS,
    parent_size: int = DEFAULT_PARENT_SIZE_WORDS,
    parent_overlap: int = DEFAULT_PARENT_OVERLAP_WORDS,
) -> List[Chunk]:
    """Chunk documents with structure boundaries or the legacy sliding baseline."""
    if ingest_result.is_scanned_or_empty:
        return []
    if strategy not in {"structure", "sliding"}:
        raise ValueError("strategy must be 'structure' or 'sliding'")
    if strategy == "sliding":
        return _assign_document_chunk_indices(_chunk_sliding(
            ingest_result, document_id,
            chunk_size or DEFAULT_CHUNK_SIZE_WORDS,
            overlap if overlap is not None else DEFAULT_OVERLAP_WORDS,
        ))

    if ingest_result.file_type.value == "xlsx":
        return _assign_document_chunk_indices(_chunk_xlsx_tables(
            ingest_result, document_id, child_size=child_size,
            child_overlap=child_overlap, parent_size=parent_size,
        ))

    chunks = []
    for page in ingest_result.pages:
        if not page.text.strip():
            continue
        chunks.extend(_chunk_structure_page(
            ingest_result, document_id, page, child_size=child_size,
            child_overlap=child_overlap, parent_size=parent_size,
            parent_overlap=parent_overlap,
        ))
    return _assign_document_chunk_indices(chunks)
