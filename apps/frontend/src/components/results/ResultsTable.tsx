import { useMemo, useState } from "react";
import type { SqlCell, SqlRow } from "./sqlResultTypes";

export function displayCell(value: SqlCell | undefined) {
  if (value == null) return "?";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export default function ResultsTable({ columns, rows }: { columns: string[]; rows: SqlRow[] }) {
  const [sort, setSort] = useState<{ column: string; direction: "ascending" | "descending" } | null>(null);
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

  return (
    <div className="max-w-full overflow-x-auto rounded-md border border-line">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">SQL query results</caption>
        <thead className="bg-subtle text-muted">
          <tr>
            {columns.map((column) => {
              const direction = sort?.column === column ? sort.direction : undefined;
              return (
                <th key={column} scope="col" aria-sort={direction} className="px-4 py-3 font-medium">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded text-left"
                    onClick={() => setSort({ column, direction: direction === "ascending" ? "descending" : "ascending" })}
                  >
                    {column}
                    <span aria-hidden="true">{direction === "ascending" ? "?" : direction === "descending" ? "?" : "?"}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column} className="max-w-80 px-4 py-3 align-top wrap-anywhere">{displayCell(row[column])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
