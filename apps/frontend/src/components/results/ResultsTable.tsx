import { useMemo, useState } from "react";
import Button from "../ui/Button";
import type { SqlCell, SqlRow } from "./sqlResultTypes";

export function displayCell(value: SqlCell | undefined) {
  if (value == null) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function escapeCsvCell(value: SqlCell | undefined) {
  if (value == null) return '""';
  let text = displayCell(value);
  if (typeof value === "string" && (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) {
    text = "'" + text;
  }
  return '"' + text.replaceAll('"', '""') + '"';
}

function downloadCsv(columns: string[], rows: SqlRow[]) {
  const csv = [columns.map(escapeCsvCell), ...rows.map((row) => columns.map((column) => escapeCsvCell(row[column])))]
    .map((line) => line.join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "query-results.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PAGE_SIZE = 25;

export default function ResultsTable({ columns, rows }: { columns: string[]; rows: SqlRow[] }) {
  const [sort, setSort] = useState<{ column: string; direction: "ascending" | "descending" } | null>(null);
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
    <>
    {sorted.length > 0 && (
      <Button type="button" className="self-start" variant="secondary" onClick={() => downloadCsv(columns, sorted)}>
        Download CSV
      </Button>
    )}
    <div
      role="region"
      aria-label="Scrollable query results"
      tabIndex={0}
      className="min-w-0 max-w-full overflow-x-auto rounded-md border border-line focus-visible:outline-2 focus-visible:outline-accent"
    >
      <table className="w-max min-w-full text-left text-sm">
        <caption className="sr-only">SQL query results</caption>
        <thead className="bg-subtle text-muted">
          <tr>
            {columns.map((column) => {
              const direction = sort?.column === column ? sort.direction : undefined;
              return (
                <th key={column} scope="col" aria-sort={direction} className="max-w-48 px-4 py-3 font-medium">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-accent"
                    onClick={() => setSort({ column, direction: direction === "ascending" ? "descending" : "ascending" })}
                  >
                    <span className="min-w-0 wrap-anywhere">{column}</span>
                    <span aria-hidden="true">{direction === "ascending" ? "↑" : direction === "descending" ? "↓" : "↕"}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.slice(start, start + PAGE_SIZE).map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column} className="max-w-48 px-4 py-3 align-top wrap-anywhere sm:max-w-80">{displayCell(row[column])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {lastPage > 0 && (
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
        <p aria-live="polite">{start + 1}–{Math.min(start + PAGE_SIZE, sorted.length)} of {sorted.length} rows</p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
          <Button type="button" variant="secondary" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>Next</Button>
        </div>
      </div>
    )}
    </>
  );
}
