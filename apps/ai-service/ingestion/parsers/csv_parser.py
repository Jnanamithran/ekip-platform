"""Extract CSV records as row-sized, source-addressable retrieval units."""

import csv
import os
from pathlib import Path
from openpyxl.utils import get_column_letter

from ..schema import FileType, IngestResult, IngestionLimitExceeded, PageContent

DEFAULT_MAX_CSV_ROWS = 50_000
DEFAULT_MAX_CSV_CELLS = 250_000


def _positive_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer")
    return value


def csv_reader(stream):
    sample = stream.read(8192)
    stream.seek(0)
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t;|")
    except csv.Error:
        dialect = csv.excel
    return csv.reader(stream, dialect)


def parse_csv(file_path: str, filename: str) -> IngestResult:
    max_rows = _positive_int_env("MAX_CSV_ROWS", DEFAULT_MAX_CSV_ROWS)
    max_cells = _positive_int_env("MAX_CSV_CELLS", DEFAULT_MAX_CSV_CELLS)
    pages = []
    cell_count = 0
    row_count = 0
    with open(file_path, "r", encoding="utf-8-sig", newline="") as stream:
        reader = csv_reader(stream)
        header = next(reader, None)
        if header is None:
            return IngestResult(
                filename=filename, file_type=FileType.CSV, pages=[],
                is_scanned_or_empty=True, warning="No header or data rows found.",
            )
        row_count += 1
        cell_count += len(header)
        if row_count > max_rows:
            raise IngestionLimitExceeded(f"CSV exceeds the {max_rows:,} row limit (MAX_CSV_ROWS).")
        if cell_count > max_cells:
            raise IngestionLimitExceeded(f"CSV exceeds the {max_cells:,} cell limit (MAX_CSV_CELLS).")
        headers = [cell.strip() or f"Column {index}" for index, cell in enumerate(header, 1)]
        for row_number, row in enumerate(reader, start=2):
            row_count += 1
            cell_count += len(row)
            if row_count > max_rows:
                raise IngestionLimitExceeded(f"CSV exceeds the {max_rows:,} row limit (MAX_CSV_ROWS).")
            if cell_count > max_cells:
                raise IngestionLimitExceeded(f"CSV exceeds the {max_cells:,} cell limit (MAX_CSV_CELLS).")
            fields = [
                f"{headers[index]}: {value.strip()}"
                for index, value in enumerate(row[:len(headers)])
                if value.strip()
            ]
            if fields:
                pages.append(PageContent(
                    page_num=row_number,
                    sheet_name=Path(filename).stem,
                    cell_range=f"A{row_number}:{get_column_letter(max(1, len(headers)))}{row_number}",
                    text=f"CSV row {row_number} | " + " | ".join(fields),
                ))

    empty = not pages
    return IngestResult(
        filename=filename,
        file_type=FileType.CSV,
        pages=pages,
        is_scanned_or_empty=empty,
        warning="No data rows found." if empty else None,
    )
