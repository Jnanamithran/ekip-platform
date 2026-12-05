"""
XLSX parser using openpyxl.
Each row becomes one PageContent unit (row-per-chunk), prefixed with the
sheet name and header row so retrieval keeps row-level context intact.
Good for factual/lookup-style queries (e.g. "what's the price of item X").
"""

import openpyxl
from ..schema import IngestResult, PageContent, FileType


def parse_xlsx(file_path: str, filename: str) -> IngestResult:
    wb = openpyxl.load_workbook(file_path, data_only=True)
    pages = []

    for sheet in wb.worksheets:
        rows = list(sheet.iter_rows(values_only=True))
        if not rows:
            continue

        headers = {
            column: str(cell)
            for column, cell in enumerate(rows[0], start=1)
            if cell is not None and str(cell).strip()
        }

        for row_num, row in enumerate(rows[1:], start=2):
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

    return IngestResult(
        filename=filename,
        file_type=FileType.XLSX,
        pages=pages,
        is_scanned_or_empty=is_empty,
        warning="No data rows found in any sheet." if is_empty else None,
    )
