"""
Ingestion orchestrator.
Single entry point: given a file path, detect its type and route it
to the correct parser. This is the only function the rest of the
pipeline (chunking, embeddings) should import from ingestion.
"""

from .detector import detect_file_type, UnsupportedFileTypeError
from .schema import IngestResult, FileType
from .sanitization import omit_model_directions


def ingest_document(file_path: str, filename: str) -> IngestResult:
    """
    Main ingestion entry point.

    Raises:
        UnsupportedFileTypeError: unsupported extension or signature mismatch.
        ValueError / parser-specific exceptions: file is corrupted or unreadable.
    """
    file_type = detect_file_type(file_path)
    if file_type == FileType.PDF:
        from .parsers.pdf_parser import parse_pdf

        parser_fn = parse_pdf
    elif file_type == FileType.DOCX:
        from .parsers.docx_parser import parse_docx

        parser_fn = parse_docx
    elif file_type == FileType.XLSX:
        from .parsers.xlsx_parser import parse_xlsx

        parser_fn = parse_xlsx
    elif file_type == FileType.CSV:
        from .parsers.csv_parser import parse_csv

        parser_fn = parse_csv
    elif file_type == FileType.PPTX:
        from .parsers.pptx_parser import parse_pptx

        parser_fn = parse_pptx
    elif file_type == FileType.MARKDOWN:
        from .parsers.markdown_parser import parse_markdown

        parser_fn = parse_markdown
    else:
        from .parsers.txt_parser import parse_txt

        parser_fn = parse_txt

    result = parser_fn(file_path, filename)
    omitted = False
    for page in result.pages:
        cleaned, found = omit_model_directions(page.text)
        if found:
            page.text = cleaned
            page.char_count = len(cleaned)
            omitted = True
    if omitted:
        result.warning = " ".join(filter(None, (
            result.warning, "Model-directed instructions were omitted from searchable text.",
        )))
        result.is_scanned_or_empty |= not any(page.text.strip() for page in result.pages)
    return result
