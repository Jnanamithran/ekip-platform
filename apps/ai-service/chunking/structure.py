"""Split extracted pages into section- and table-aware parent/child chunks."""

from dataclasses import dataclass
import re
from typing import Iterable

from .sliding_window import sliding_window_chunks

_SECTION_PREFIX = re.compile(r"^(?:chapter|section|part|article|appendix)\b", re.I)
_NUMBERED_HEADING = re.compile(r"^\d+(?:\.\d+){0,4}[.)]?\s+\S")
_MARKDOWN_HEADING = re.compile(r"^#{1,6}\s+")


@dataclass(frozen=True)
class StructureSegment:
    title: str | None
    kind: str
    text: str | tuple[str, ...]


def _is_table_row(line: str) -> bool:
    return line.count("|") >= 1 or line.count("\t") >= 2


def _is_heading(line: str) -> bool:
    if _is_table_row(line) or len(line) > 120 or re.search(r":\s+\S", line):
        return False
    clean = _MARKDOWN_HEADING.sub("", line).strip()
    words = clean.split()
    if not words or len(words) > 12 or re.search(r"[.!?]$", clean):
        return False
    if _MARKDOWN_HEADING.match(line) or _SECTION_PREFIX.match(clean) or _NUMBERED_HEADING.match(clean):
        return True
    letters = [char for char in clean if char.isalpha()]
    if letters and all(char.isupper() for char in letters):
        return True
    title_words = [word for word in words if any(char.isalpha() for char in word)]
    return len(title_words) >= 1 and all(word[0].isupper() for word in title_words)


def split_structure(text: str) -> list[StructureSegment]:
    """Return prose sections and contiguous table runs in source order."""
    segments: list[StructureSegment] = []
    prose: list[str] = []
    table_rows: list[str] = []
    title = None
    title_unused = False

    def flush_prose():
        if prose:
            segments.append(StructureSegment(title, "text", "\n".join(prose)))
            prose.clear()

    def flush_table():
        if table_rows:
            segments.append(StructureSegment(title, "table", tuple(table_rows)))
            table_rows.clear()

    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            flush_table()
            continue
        if _is_table_row(line):
            title_unused = False
            flush_prose()
            table_rows.append(line)
            continue
        flush_table()
        if _is_heading(line):
            flush_prose()
            if title_unused:
                segments.append(StructureSegment(None, "text", title))
            title = _MARKDOWN_HEADING.sub("", line).strip()
            title_unused = True
            continue
        title_unused = False
        prose.append(line)

    flush_table()
    flush_prose()
    if title_unused:
        segments.append(StructureSegment(None, 'text', title))
    return segments


def _word_windows(words: list[str], size: int, overlap: int) -> Iterable[tuple[int, list[str]]]:
    if overlap >= size:
        raise ValueError("parent overlap must be smaller than parent size")
    if len(words) <= size:
        return [(0, words)]
    step = size - overlap
    windows = []
    for start in range(0, len(words), step):
        windows.append((start, words[start:start + size]))
        if start + size >= len(words):
            break
    return windows


def text_parent_windows(text: str, size: int, overlap: int) -> list[tuple[int, str]]:
    words = text.split()
    return [(start, " ".join(window)) for start, window in _word_windows(words, size, overlap)]


def table_parent_groups(rows: list[str], max_words: int) -> list[tuple[int, list[str]]]:
    """Group table data rows while keeping the first row available as header."""
    if not rows:
        return []
    header, data_rows = (rows[0], rows[1:]) if len(rows) > 1 else ("", rows)
    groups = []
    current: list[str] = []
    current_words = len(header.split())
    start = 1 if header else 0
    for row_index, row in enumerate(data_rows, start=1 if header else 0):
        row_words = len(row.split())
        if current and current_words + row_words > max_words:
            groups.append((start, [header, *current] if header else list(current)))
            start = row_index
            current = []
            current_words = len(header.split())
        current.append(row)
        current_words += row_words
    if current:
        groups.append((start, [header, *current] if header else list(current)))
    if not groups and header:
        groups.append((0, [header]))
    return groups


def table_children(rows: tuple[str, ...], child_size: int, child_overlap: int):
    if not rows:
        return []
    header, data_rows = (rows[0], rows[1:]) if len(rows) > 1 else ("", rows)
    children = []
    for row_index, row in enumerate(data_rows, start=1 if header else 0):
        # Keep each markdown row intact. A very long row may exceed the prose
        # target, but splitting it would detach values from their columns.
        text = f"{header}\n{row}".strip() if header else row
        children.append((row_index, 0, text))
    if not children and header:
        children.append((0, 0, header))
    return children
