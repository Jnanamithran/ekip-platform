import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from "lucide-react";
import Button from "../ui/Button";
import { displayCell } from "./displayCell";

function escapeCsvCell(value) {
  if (value == null) return '""';
  let text = displayCell(value);
  if (typeof value === "string" && (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) {
    text = "'" + text;
  }
  return '"' + text.replaceAll('"', '""') + '"';
}

export function downloadResultsCsv(columns, rows) {
  const csv = [
    columns.map(escapeCsvCell),
    ...rows.map((row) => columns.map((column) => escapeCsvCell(row[column]))),
  ]
    .map((line) => line.join(","))
    .join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "query-results.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PAGE_SIZE = 25;

export default function ResultsTable({ columns, rows, hideExport = false }) {
  const [sort, setSort] = useState(null);
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const direction = sort.direction === "ascending" ? 1 : -1;
    return [...rows].sort((first, second) => {
      const a = first[sort.column];
      const b = second[sort.column];
      if (a == null || b == null) return Number(a == null) - Number(b == null);
      if (typeof a === "number" && typeof b === "number") return direction * (a - b);
      return direction * displayCell(a).localeCompare(displayCell(b), undefined, { numeric: true });
    });
  }, [rows, sort]);

  const lastPage = Math.max(0, Math.ceil(sorted.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * PAGE_SIZE;

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {!hideExport && sorted.length > 0 && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => downloadResultsCsv(columns, sorted)}
          >
            <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      )}
      <div
        role="region"
        aria-label="Scrollable query results"
        tabIndex={0}
        className="min-w-0 max-w-full overflow-x-auto rounded-lg border border-line bg-background focus-visible:outline-1"
      >
        <table className="w-max min-w-full text-left text-[13px]">
          <caption className="sr-only">SQL query results</caption>
          <thead className="border-b border-line bg-rail text-secondary">
            <tr>
              {columns.map((column) => {
                const direction = sort?.column === column ? sort.direction : undefined;
                const SortIcon =
                  direction === "ascending"
                    ? ArrowUp
                    : direction === "descending"
                      ? ArrowDown
                      : ArrowUpDown;
                return (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={direction}
                    className="max-w-48 px-3.5 py-2.5 font-mono text-[11px] font-medium uppercase tracking-wider"
                  >
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded text-left transition-colors hover:text-content"
                      onClick={() =>
                        setSort({
                          column,
                          direction: direction === "ascending" ? "descending" : "ascending",
                        })
                      }
                    >
                      <span className="min-w-0 wrap-anywhere">{column}</span>
                      <SortIcon className="size-3 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {sorted.slice(start, start + PAGE_SIZE).map((row, index) => (
              <tr key={index} className="transition-colors hover:bg-subtle/60">
                {columns.map((column) => (
                  <td
                    key={column}
                    className="max-w-48 px-3.5 py-2.5 align-top font-mono text-xs tabular-nums wrap-anywhere text-content sm:max-w-80"
                  >
                    {displayCell(row[column])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <p aria-live="polite" className="font-mono tabular-nums">
            {start + 1}–{Math.min(start + PAGE_SIZE, sorted.length)} of {sorted.length} rows
          </p>
          <div className="flex gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
