"""
XLSX parser using openpyxl.
Each row becomes one PageContent unit (row-per-chunk), prefixed with the
sheet name and header row so retrieval keeps row-level context intact.
Good for factual/lookup-style queries (e.g. "what's the price of item X").
"""

import logging
import os
from contextlib import closing
from zipfile import ZipFile

import openpyxl
from openpyxl.utils import column_index_from_string, get_column_letter
from ..schema import IngestResult, IngestionLimitExceeded, PageContent, FileType


logger = logging.getLogger(__name__)
DEFAULT_MAX_XLSX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
DEFAULT_MAX_XLSX_CELLS = 250_000


def _positive_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer")
    return value


def _check_xlsx_limits(file_path: str) -> None:
    max_bytes = _positive_int_env("MAX_XLSX_UNCOMPRESSED_BYTES", DEFAULT_MAX_XLSX_UNCOMPRESSED_BYTES)
    max_cells = _positive_int_env("MAX_XLSX_CELLS", DEFAULT_MAX_XLSX_CELLS)

    with ZipFile(file_path) as archive:
        uncompressed = sum(info.file_size for info in archive.infolist())
    if uncompressed > max_bytes:
        raise IngestionLimitExceeded(
            f"XLSX uncompressed size ({uncompressed:,} bytes) exceeds the "
            f"{max_bytes:,} byte limit (MAX_XLSX_UNCOMPRESSED_BYTES)."
        )

    cell_count = 0
    with closing(openpyxl.load_workbook(file_path, read_only=True, data_only=True, keep_links=False)) as wb:
        for sheet in wb.worksheets:
            if sheet.sheet_state != "visible":
                continue
            sheet.reset_dimensions()
            for row in sheet.iter_rows(values_only=True):
                cell_count += len(row)
                if cell_count > max_cells:
                    raise IngestionLimitExceeded(
                        f"XLSX exceeds the {max_cells:,} cell limit (MAX_XLSX_CELLS)."
                    )


def _hidden_columns(sheet):
    ranges = []
    for name, dimension in sheet.column_dimensions.items():
        if dimension.hidden:
            start = dimension.min or column_index_from_string(name)
            ranges.append((start, dimension.max or start))
    return ranges


def _hidden_cell(sheet, columns, cell):
    row_dimensions = sheet.row_dimensions.get(cell.row)
    return (
        (row_dimensions is not None and row_dimensions.hidden)
        or any(start <= cell.column <= end for start, end in columns)
        or cell.number_format == ";;;"
    )


def _count_uncached_formulas(file_path: str, cached_workbook: openpyxl.Workbook) -> int:
    count = 0
    with closing(openpyxl.load_workbook(file_path, read_only=True, keep_links=False)) as formula_workbook:
        for sheet in formula_workbook.worksheets:
            cached_sheet = cached_workbook[sheet.title]
            if cached_sheet.sheet_state != "visible":
                continue
            hidden_columns = _hidden_columns(cached_sheet)
            # Read through the actual rows even if the file's dimension metadata is stale.
            sheet.reset_dimensions()
            for row in sheet.iter_rows():
                for cell in row:
                    if cell.data_type == "f":
                        cached = cached_sheet[cell.coordinate]
                        if _hidden_cell(cached_sheet, hidden_columns, cached):
                            continue
                        # openpyxl reads an empty formula string as None with type "str".
                        if cached.value is None and cached.data_type != "str":
                            count += 1
    return count


def parse_xlsx(file_path: str, filename: str) -> IngestResult:
    _check_xlsx_limits(file_path)
    pages = []
    omitted_hidden = False
    with closing(openpyxl.load_workbook(file_path, data_only=True)) as workbook:
        uncached_count = _count_uncached_formulas(file_path, workbook)

        for sheet in workbook.worksheets:
            if sheet.sheet_state != "visible":
                omitted_hidden = True
                continue
            hidden_columns = _hidden_columns(sheet)

            def visible_value(cell):
                nonlocal omitted_hidden
                if cell.value is None:
                    return ""
                if _hidden_cell(sheet, hidden_columns, cell):
                    omitted_hidden = True
                    return ""
                value = str(cell.value)
                return value if value.strip() else ""

            rows = sheet.iter_rows()
            header_row = next(rows, None)
            if header_row is None:
                continue

            headers = {
                column: value
                for column, cell in enumerate(header_row, start=1)
                if (value := visible_value(cell))
            }

            for row_num, row in enumerate(rows, start=2):
                values = [visible_value(cell) for cell in row]

                # e.g. "Sheet: Inventory | Name: Widget A | Price: 250 | Stock: 12"
                paired = [
                    f"{headers.get(column, f'Column {column}')}: {value}"
                    for column, value in enumerate(values, start=1)
                    if value
                ]
                if not paired:
                    continue

                row_text = f"Sheet: {sheet.title} | " + " | ".join(paired)
                last_column = max(len(values), max(headers, default=1))
                pages.append(PageContent(
                    page_num=row_num,
                    text=row_text,
                    sheet_name=sheet.title,
                    cell_range=f"A{row_num}:{get_column_letter(last_column)}{row_num}",
                ))

    is_empty = len(pages) == 0
    warning = "No data rows found in any sheet." if is_empty else None
    if uncached_count:
        cells = "cell" if uncached_count == 1 else "cells"
        formula_warning = (
            f"Cached results are missing for {uncached_count} XLSX formula {cells}. "
            "Recalculate and save the workbook, then upload it again."
        )
        logger.warning("%r: %s", filename, formula_warning)
        warning = formula_warning
    if omitted_hidden:
        warning = " ".join(filter(None, (warning, "Hidden spreadsheet content was omitted.")))

    return IngestResult(
        filename=filename,
        file_type=FileType.XLSX,
        pages=pages,
        is_scanned_or_empty=is_empty,
        warning=warning,
    )
