import Card from "../ui/Card";
import QueryBars from "./QueryBars";
import ResultLine from "./ResultLine";
import { getChartData } from "./chartData";
import type { SqlResult } from "./sqlResultTypes";

export default function SqlChart({ result }: { result: SqlResult }) {
  const chart = getChartData(result);
  if (!chart || chart.type === "pie") return null;
  return (
    <Card className="min-w-0 p-4">
      <h2 className="text-sm font-semibold wrap-anywhere">{chart.title}</h2>
      {chart.type === "line"
        ? <ResultLine data={chart.points} title={chart.title} />
        : <QueryBars data={chart.points} title={chart.title} />}
    </Card>
  );
}
