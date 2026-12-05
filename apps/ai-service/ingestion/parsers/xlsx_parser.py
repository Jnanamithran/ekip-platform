"""
XLSX parser using openpyxl.
Each row becomes one PageContent unit (row-per-chunk), prefixed with the
sheet name and header row so retrieval keeps row-level context intact.
Good for factual/lookup-style queries (e.g. "what's the price of item X").
"""

import logging
from contextlib import closing

import openpyxl
from ..schema import IngestResult, PageContent, FileType


logger = logging.getLogger(__name__)


def _count_uncached_formulas(file_path: str, cached_workbook: openpyxl.Workbook) -> int:
    count = 0
    with closing(openpyxl.load_workbook(file_path, read_only=True, keep_links=False)) as formula_workbook:
        for sheet in formula_workbook.worksheets:
            # Read through the actual rows even if the file's dimension metadata is stale.
            sheet.reset_dimensions()
            cached_sheet = cached_workbook[sheet.title]
            for row in sheet.iter_rows():
                for cell in row:
                    if cell.data_type == "f":
                        cached = cached_sheet[cell.coordinate]
                        # openpyxl reads an empty formula string as None with type "str".
                        if cached.value is None and cached.data_type != "str":
                            count += 1
    return count


def parse_xlsx(file_path: str, filename: str) -> IngestResult:
    pages = []
    with closing(openpyxl.load_workbook(file_path, data_only=True)) as workbook:
        uncached_count = _count_uncached_formulas(file_path, workbook)

        for sheet in workbook.worksheets:
            rows = sheet.iter_rows(values_only=True)
            header_row = next(rows, None)
            if header_row is None:
                continue

            headers = {
                column: str(cell)
                for column, cell in enumerate(header_row, start=1)
                if cell is not None and str(cell).strip()
            }

            for row_num, row in enumerate(rows, start=2):
                values = [str(c) if c is not None else "" for c in row]

                # e.g. "Sheet: Inventory | Name: Widget A | Price: 250 | Stock: 12"
                paired = [
                    f"{headers.get(column, f'Column {column}')}: {value}"
                    for column, value in enumerate(values, start=1)
                    if value.strip()
                ]
                if not paired:
                    continue

                row_text = f"Sheet: {sheet.title} | " + " | ".join(paired)
                pages.append(PageContent(page_num=row_num, text=row_text, sheet_name=sheet.title))

    is_empty = len(pages) == 0
    warning = "No data rows found in any sheet." if is_empty else None
    if uncached_count:
        cells = "cell" if uncached_count == 1 else "cells"
        warning = (
            f"Cached results are missing for {uncached_count} XLSX formula {cells}. "
            "Recalculate and save the workbook, then upload it again."
        )
        logger.warning("%r: %s", filename, warning)

    return IngestResult(
        filename=filename,
        file_type=FileType.XLSX,
        pages=pages,
        is_scanned_or_empty=is_empty,
        warning=warning,
    )
