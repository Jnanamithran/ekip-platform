# Spreadsheet Query

Open **Spreadsheet Query** in Tools to run SQLite SELECT queries over an
indexed CSV or an XLSX worksheet. The file must have a retained source,
and the caller needs document search, access to the selected document,
and the **View personal data** grant. EKIP rechecks
these permissions and the document edition before returning results.

Choose a file and worksheet. Expand **Columns in records** to see SQL
names, original headers, and source column letters. The first record is
the header. Use `_row` to include the source row in results.

```sql
SELECT category, COUNT(*) AS item_count, SUM(amount) AS total
FROM records
GROUP BY category
ORDER BY total DESC
```

The query uses one in-memory database for the selected worksheet. It
supports read-only SELECT and common aggregate and text functions.
Results are capped at 100 rows. Add a filter or aggregation for smaller
results. Queries and their results are excluded from the audit event.

CSV columns containing only plain numeric values are typed as numbers.
Leading-zero identifiers and mixed columns stay text. XLSX reads cached
formula results and skips hidden worksheets, rows, columns, and cells.
Recalculate and save the workbook if formula values are missing.

The limit is 10 MiB per file, 24 MiB per expanded XLSX, 20,000 data rows,
128 columns, and 250,000 cells. SQL statements can contain up to 4,000
characters and run within a bounded SQLite work budget.
