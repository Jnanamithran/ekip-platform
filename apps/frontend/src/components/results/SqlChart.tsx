import Card from "../ui/Card";
import QueryBars from "./QueryBars";
import { getChartData } from "./chartData";
import type { SqlResult } from "./sqlResultTypes";

export default function SqlChart({ result }: { result: SqlResult }) {
  const chart = getChartData(result);
  if (!chart || chart.type !== "bar") return null;
  return (
    <Card className="min-w-0 p-4">
      <h2 className="text-sm font-semibold wrap-anywhere">{chart.title}</h2>
      <QueryBars data={chart.points} title={chart.title} />
    </Card>
  );
}
