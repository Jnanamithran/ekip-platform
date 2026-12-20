"""Keep Markdown text and give each section a stable source line."""

import re
from pathlib import Path

from ..schema import FileType, IngestResult, PageContent

HEADING = re.compile(r"^[ ]{0,3}#{1,6}(?:[ \t]|$)")
FENCE = re.compile(r"^[ ]{0,3}([~]{3,}|[\x60]{3,})(.*)$")


def parse_markdown(file_path: str, filename: str) -> IngestResult:
    text = Path(file_path).read_text(encoding="utf-8-sig")
    if "\0" in text:
        raise ValueError("Markdown must contain text.")
    start = 1
    lines = []
    pages = []
    fence = None
    for number, line in enumerate(text.splitlines(), 1):
        marker = FENCE.match(line)
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = None
        elif marker:
            fence = marker[1]
        elif HEADING.match(line):
            section = "\n".join(lines).strip()
            if section:
                pages.append(PageContent(page_num=start, text=section))
            start, lines = number, []
        lines.append(line)
    section = "\n".join(lines).strip()
    if section:
        pages.append(PageContent(page_num=start, text=section))
    return IngestResult(
        filename=filename, file_type=FileType.MARKDOWN, pages=pages,
        is_scanned_or_empty=not pages, warning=None if pages else "File is empty.",
    )
