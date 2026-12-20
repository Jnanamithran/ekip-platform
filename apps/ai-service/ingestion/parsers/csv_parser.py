"""Extract CSV records as row-sized, source-addressable retrieval units."""

import csv
from pathlib import Path
from openpyxl.utils import get_column_letter

from ..schema import FileType, IngestResult, PageContent


def csv_reader(stream):
    sample = stream.read(8192)
    stream.seek(0)
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t;|")
    except csv.Error:
        dialect = csv.excel
    return csv.reader(stream, dialect)


def parse_csv(file_path: str, filename: str) -> IngestResult:
    pages = []
    with open(file_path, "r", encoding="utf-8-sig", newline="") as stream:
        reader = csv_reader(stream)
        header = next(reader, None)
        if header is None:
            return IngestResult(
                filename=filename, file_type=FileType.CSV, pages=[],
                is_scanned_or_empty=True, warning="No header or data rows found.",
            )
        headers = [cell.strip() or f"Column {index}" for index, cell in enumerate(header, 1)]
        for row_number, row in enumerate(reader, start=2):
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
