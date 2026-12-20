"""Query one authorized spreadsheet using a private, read-only SQLite database."""
import csv
from contextlib import closing
from datetime import date, time, timedelta
from io import BytesIO, StringIO
import math
from pathlib import Path
import re
import sqlite3
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException

from ingestion.parsers.csv_parser import csv_reader
from ingestion.parsers.xlsx_parser import _hidden_cell, _hidden_columns


MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_WORKBOOK_BYTES = 24 * 1024 * 1024
MAX_ROWS = 20000
MAX_COLUMNS = 128
MAX_CELLS = 250000
MAX_RESULT_ROWS = 100
MAX_SQL_LENGTH = 4000
TABLE_NAME = "records"
SAFE_FUNCTIONS = {
    "abs", "avg", "coalesce", "count", "date", "datetime", "glob", "group_concat", "ifnull",
    "instr", "julianday", "length", "like", "lower", "ltrim", "max", "min", "nullif",
    "replace", "round", "rtrim", "strftime", "substr", "substring", "sum", "total", "trim", "upper",
}
NUMBER = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?")


class SpreadsheetQueryError(ValueError):
    pass


def _scalar(value):
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, str) and len(value) > 8192:
        raise SpreadsheetQueryError("A spreadsheet cell exceeds the 8,192 character query limit.")
    return value


def _csv_data(content, title):
    with StringIO(content.decode("utf-8-sig"), newline="") as stream:
        reader = csv_reader(stream)
        headers = next(reader, [])
        if not headers or len(headers) > MAX_COLUMNS:
            raise SpreadsheetQueryError("CSV needs a header row with 1–128 columns.")
        rows = []
        for row_number, row in enumerate(reader, 2):
            if row_number > MAX_ROWS + 1 or (row_number - 1) * len(headers) > MAX_CELLS:
                raise SpreadsheetQueryError("This CSV exceeds the 20,000 row or 250,000 cell query limit.")
            if any(value.strip() for value in row[len(headers):]):
                raise SpreadsheetQueryError("A CSV record contains data beyond the header columns.")
            values = [_scalar(value.strip()) or None for value in row[:len(headers)]]
            if any(value is not None for value in values):
                rows.append([row_number, *values, *([None] * (len(headers) - len(values)))])

    # Preserve leading zeroes and mixed text columns, including identifier fields.
    for index in range(1, len(headers) + 1):
        present = [row[index] for row in rows if row[index] is not None]
        if present and all(len(value) <= 15 and NUMBER.fullmatch(value) for value in present):
            for row in rows:
                value = row[index]
                if value is not None:
                    row[index] = float(value) if "." in value else int(value)
    return [title], title, [(get_column_letter(i), _scalar(value)) for i, value in enumerate(headers, 1)], rows


def _xlsx_data(content, selected):
    with ZipFile(BytesIO(content)) as archive:
        entries = archive.infolist()
        if len(entries) > 2000 or sum(entry.file_size for entry in entries) > MAX_WORKBOOK_BYTES:
            raise SpreadsheetQueryError("This XLSX exceeds the 24 MiB expanded workbook query limit.")

    with closing(load_workbook(BytesIO(content), data_only=True, keep_links=False)) as workbook:
        sheets = [sheet.title for sheet in workbook.worksheets if sheet.sheet_state == "visible"]
        if not sheets:
            raise SpreadsheetQueryError("The workbook has no visible worksheets.")
        title = selected or sheets[0]
        if title not in sheets:
            raise SpreadsheetQueryError("Select a visible worksheet.")
        sheet = workbook[title]
        height, width = sheet.max_row, sheet.max_column
        if height > MAX_ROWS + 1 or width > MAX_COLUMNS or height * width > MAX_CELLS:
            raise SpreadsheetQueryError("This worksheet exceeds the 20,000 row, 128 column, or 250,000 cell query limit.")
        hidden_columns = _hidden_columns(sheet)
        columns = [column for column in range(1, width + 1)
                   if not any(start <= column <= end for start, end in hidden_columns)]

        def visible(cell):
            return None if cell.data_type == "e" or _hidden_cell(sheet, hidden_columns, cell) else _scalar(cell.value)

        if not columns:
            raise SpreadsheetQueryError("The selected worksheet has no visible columns.")
        headers = [(get_column_letter(column), visible(sheet.cell(1, column))) for column in columns]
        rows = []
        for row_number in range(2, height + 1):
            values = [visible(sheet.cell(row_number, column)) for column in columns]
            if any(value is not None and value != "" for value in values):
                rows.append([row_number, *values])
    return sheets, title, headers, rows


def _sql_columns(headers):
    used = {"_row", "_rowid_", "rowid", "oid"}
    columns = []
    for letter, label in headers:
        header = str(label).strip() if label is not None else ""
        name = re.sub(r"[^a-z0-9_]+", "_", header.lower()).strip("_")[:64] or f"column_{letter.lower()}"
        if name in used:
            name += "_" + letter.lower()
        while name in used:
            name += "_"
        used.add(name)
        columns.append({"name": name, "header": header, "column": letter})
    return columns


def _json_value(value):
    if isinstance(value, bytes) or (isinstance(value, float) and not math.isfinite(value)):
        raise SpreadsheetQueryError("SQL returned a binary or non-finite value.")
    if isinstance(value, int) and abs(value) > 2**53 - 1:
        return str(value)
    return value


def _run_sql(columns, input_rows, sql):
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("PRAGMA trusted_schema = OFF")
        db.execute("PRAGMA temp_store = MEMORY")
        names = ", ".join('"' + column["name"] + '"' for column in columns)
        db.execute(f'CREATE TABLE records ("_row" INTEGER PRIMARY KEY, {names})')
        placeholders = ", ".join(["?"] * (len(columns) + 1))
        db.executemany(f"INSERT INTO records VALUES ({placeholders})", input_rows)
        db.execute("PRAGMA query_only = ON")
        db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, MAX_SQL_LENGTH * 4)
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 128 * 1024)
        db.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, MAX_COLUMNS + 1)
        db.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 50)
        db.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 5)
        read_sheet = False

        def authorize(action, arg1, arg2, database, _source):
            nonlocal read_sheet
            if action == sqlite3.SQLITE_SELECT:
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_READ and arg1 == TABLE_NAME and database in ("main", None):
                read_sheet = True
                return sqlite3.SQLITE_OK
            if action == sqlite3.SQLITE_FUNCTION and arg2 in SAFE_FUNCTIONS:
                return sqlite3.SQLITE_OK
            return sqlite3.SQLITE_DENY

        remaining = 2000

        def spend_work():
            nonlocal remaining
            remaining -= 1
            return remaining <= 0

        db.set_authorizer(authorize)
        db.set_progress_handler(spend_work, 1000)
        try:
            result = db.execute(sql)
            if not read_sheet or not result.description:
                raise SpreadsheetQueryError("Run a read-only SELECT against the records table.")
            result_columns = [column[0] for column in result.description]
            if len(set(map(str.casefold, result_columns))) != len(result_columns):
                raise SpreadsheetQueryError("Give each output column a unique SQL alias.")
            rows = result.fetchmany(MAX_RESULT_ROWS + 1)
        except sqlite3.Error as error:
            if getattr(error, "sqlite_errorcode", None) == sqlite3.SQLITE_INTERRUPT:
                raise SpreadsheetQueryError("SQL exceeded its work budget. Select fewer rows or simplify the query.") from error
            raise SpreadsheetQueryError("Invalid or unsupported SQL. Use one SELECT from records.") from error
    return {
        "columns": result_columns,
        "rows": [dict(zip(result_columns, map(_json_value, row), strict=True)) for row in rows[:MAX_RESULT_ROWS]],
        "truncated": len(rows) > MAX_RESULT_ROWS,
    }


def query_spreadsheet(content, filename, sheet=None, sql=None):
    if not content or len(content) > MAX_FILE_BYTES:
        raise SpreadsheetQueryError("Spreadsheet queries support non-empty files up to 10 MiB.")
    if sql is not None and not (0 < len(sql.strip()) <= MAX_SQL_LENGTH):
        raise SpreadsheetQueryError("Enter a SELECT query of up to 4,000 characters.")
    if sql is not None and not re.match(r"\s*(?:SELECT|WITH)\b", sql, re.I):
        raise SpreadsheetQueryError("Use one read-only SELECT query.")
    path = Path(filename)
    try:
        if path.suffix.lower() == ".csv":
            if sheet and sheet != path.stem:
                raise SpreadsheetQueryError("Select the CSV table.")
            sheets, title, headers, rows = _csv_data(content, path.stem)
        elif path.suffix.lower() == ".xlsx":
            sheets, title, headers, rows = _xlsx_data(content, sheet)
        else:
            raise SpreadsheetQueryError("Select a CSV or XLSX document.")
    except (BadZipFile, InvalidFileException, UnicodeDecodeError, csv.Error, ParseError, KeyError) as error:
        raise SpreadsheetQueryError("Could not read the CSV or XLSX document.") from error
    columns = _sql_columns(headers)
    output = {"sheets": sheets, "sheet": title, "fields": columns, "table": TABLE_NAME}
    if sql is not None:
        output.update(_run_sql(columns, rows, sql))
    return output
