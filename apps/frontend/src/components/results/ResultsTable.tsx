import type { SqlCell, SqlRow } from "./sqlResultTypes";

export function displayCell(value: SqlCell | undefined) {
  if (value == null) return "?";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export default function ResultsTable({ columns, rows }: { columns: string[]; rows: SqlRow[] }) {
  return (
    <div className="max-w-full overflow-x-auto rounded-md border border-line">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">SQL query results</caption>
        <thead className="bg-subtle text-muted">
          <tr>
            {columns.map((column) => <th key={column} scope="col" className="px-4 py-3 font-medium">{column}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, index) => (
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
