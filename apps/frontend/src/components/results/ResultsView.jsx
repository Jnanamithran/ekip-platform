import { useState } from "react";
import Button from "../ui/Button";
import { getChartData } from "./chartData";
import ResultsTable from "./ResultsTable";
import SqlChart from "./SqlChart";
export default function ResultsView({ result }) {
  const chart = getChartData(result);
  const [view, setView] = useState("table");
  const current = chart ? view : "table";

  return (
    <section aria-label="SQL results" className="flex min-w-0 flex-col gap-3">
      {chart && (
        <div role="group" aria-label="Result view" className="flex flex-wrap gap-2">
          {["table", "chart"].map((option) => (
            <Button
              key={option}
              type="button"
              variant={current === option ? "primary" : "secondary"}
              aria-pressed={current === option}
              onClick={() => setView(option)}
            >
              {option === "table" ? "Table" : "Chart"}
            </Button>
          ))}
        </div>
      )}
      {current === "chart" && chart
        ? <SqlChart chart={chart} />
        : <ResultsTable columns={result.columns} rows={result.rows} />}
    </section>
  );
}
