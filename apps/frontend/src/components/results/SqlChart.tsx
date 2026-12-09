import Card from "../ui/Card";
import QueryBars from "./QueryBars";
import type { SqlResult } from "./sqlResultTypes";

export default function SqlChart({ result }: { result: SqlResult }) {
  const hint = result.chart_hint;
  if (hint?.type !== "bar" || !result.rows.length || result.rows.length > 20) return null;
  const data = result.rows.map((row) => ({
    label: String(row[hint.label_column] ?? "?"),
    value: row[hint.value_column],
  }));
  if (!data.every((point): point is { label: string; value: number } =>
    typeof point.value === "number" && Number.isFinite(point.value) && point.value >= 0
  )) return null;
  const title = hint.value_column + " by " + hint.label_column;
  return <Card className="min-w-0 p-4"><QueryBars data={data} title={title} /></Card>;
}
