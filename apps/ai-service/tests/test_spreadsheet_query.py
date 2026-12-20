from io import BytesIO

import openpyxl
import pytest

from generation.spreadsheet_query import SpreadsheetQueryError, query_spreadsheet


def test_csv_query_preserves_codes_and_source_rows():
    source = b"Product Code,Amount\n0012,25\n0024,12.50\n"
    result = query_spreadsheet(source, "Orders.csv", sql="""
        WITH totals AS (SELECT SUM(amount) AS total FROM records)
        SELECT _row, product_code, total FROM records, totals ORDER BY _row
    """)
    assert result["sheet"] == "Orders"
    assert result["rows"] == [
        {"_row": 2, "product_code": "0012", "total": 37.5},
        {"_row": 3, "product_code": "0024", "total": 37.5},
    ]


def test_workbook_queries_only_visible_cached_cells():
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.title = "Inventory"
    sheet.append(["Product", "Amount", "Private column"])
    sheet.append(["Tables", 6, "hidden value"])
    sheet.append(["Private item", 100, "hidden value"])
    sheet.append(["Chairs", 8, "hidden value"])
    sheet.column_dimensions["C"].hidden = True
    sheet.row_dimensions[3].hidden = True
    sheet["B4"].number_format = ";;;"
    private_sheet = workbook.create_sheet("Private")
    private_sheet.sheet_state = "hidden"
    private_sheet.append(["Internal", "Value"])
    stream = BytesIO()
    workbook.save(stream)
    workbook.close()
    result = query_spreadsheet(stream.getvalue(), "Inventory.xlsx", sql="SELECT * FROM records ORDER BY _row")
    assert result["sheets"] == ["Inventory"]
    assert result["rows"] == [
        {"_row": 2, "product": "Tables", "amount": 6},
        {"_row": 4, "product": "Chairs", "amount": None},
    ]
    with pytest.raises(SpreadsheetQueryError, match="visible worksheet"):
        query_spreadsheet(stream.getvalue(), "Inventory.xlsx", "Private")


@pytest.mark.parametrize("sql", [
    "UPDATE records SET amount = 1",
    "SELECT * FROM records; SELECT * FROM records",
    "SELECT name FROM sqlite_schema",
    "SELECT random() FROM records",
    "SELECT 1",
])
def test_sql_is_restricted_to_one_allowed_read(sql):
    with pytest.raises(SpreadsheetQueryError):
        query_spreadsheet(b"amount\n5\n", "Orders.csv", sql=sql)


def test_query_reports_result_truncation():
    source = ("amount\n" + "1\n" * 101).encode()
    result = query_spreadsheet(source, "Orders.csv", sql="SELECT amount FROM records")
    assert len(result["rows"]) == 100
    assert result["truncated"]
