import { useState } from "react";
import { BarChart3, Download, Table2 } from "lucide-react";
import Button from "../ui/Button";
import { getChartData } from "./chartData";
import ResultsTable, { downloadResultsCsv } from "./ResultsTable";
import SqlChart from "./SqlChart";

export default function ResultsView({ result }) {
  const chart = getChartData(result);
  const [view, setView] = useState("table");
  const current = chart ? view : "table";

  return (
    <section aria-label="SQL results" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {chart ? (
          <div
            role="group"
            aria-label="Result view"
            className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-rail p-0.5"
          >
            <button
              type="button"
              aria-pressed={current === "table"}
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                current === "table"
                  ? "bg-surface text-content shadow-xs"
                  : "text-muted hover:text-content"
              }`}
            >
              <Table2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Table
            </button>
            <button
              type="button"
              aria-pressed={current === "chart"}
              onClick={() => setView("chart")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                current === "chart"
                  ? "bg-surface text-content shadow-xs"
                  : "text-muted hover:text-content"
              }`}
            >
              <BarChart3 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Chart
            </button>
          </div>
        ) : (
          <span className="font-mono text-xs text-muted">
            {result.rows.length} {result.rows.length === 1 ? "row" : "rows"}
          </span>
        )}

        {result.rows.length > 0 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => downloadResultsCsv(result.columns, result.rows)}
          >
            <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            Export CSV
          </Button>
        )}
      </div>

      {current === "chart" && chart ? (
        <SqlChart chart={chart} />
      ) : (
        <ResultsTable columns={result.columns} rows={result.rows} hideExport />
      )}
    </section>
  );
}
