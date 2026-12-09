import Card from "../ui/Card";
import QueryBars from "./QueryBars";
import ResultLine from "./ResultLine";
import ResultPie from "./ResultPie";
import type { ChartData } from "./chartData";

export default function SqlChart({ chart }: { chart: ChartData }) {
  return (
    <Card className="min-w-0 p-4">
      <figure>
      <figcaption className="text-sm font-semibold wrap-anywhere">{chart.title}</figcaption>
      {chart.type === "line"
        ? <ResultLine data={chart.points} title={chart.title} />
        : chart.type === "pie"
          ? <ResultPie data={chart.points} title={chart.title} />
          : <QueryBars data={chart.points} title={chart.title} />}
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer font-medium text-accent">Chart values as text</summary>
        <ul className="mt-2 space-y-1 pl-4">
          {chart.points.map((point, index) => (
            <li key={index} className="wrap-anywhere">{point.label}: {point.value.toLocaleString()}</li>
          ))}
        </ul>
      </details>
      </figure>
    </Card>
  );
}
