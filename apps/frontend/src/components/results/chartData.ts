import { asChartDate, asChartNumber, detectColumnType } from "./columnTypes";
import type { ChartType, SqlResult } from "./sqlResultTypes";
import type { ChartPoint } from "./QueryBars";

export interface ChartData {
  type: ChartType;
  title: string;
  points: ChartPoint[];
}

export function getChartData(result: SqlResult): ChartData | null {
  if (!result.rows.length) return null;
  const { columns, rows, chart_hint: hint } = result;
  const dateColumn = columns.find((column) => detectColumnType(column, rows) === "date");
  const type = hint?.type ?? (dateColumn ? "line" : "bar");
  const label = hint?.label_column ?? dateColumn ?? columns.find((column) => detectColumnType(column, rows) === "category");
  const value = hint?.value_column ?? columns.find((column) => detectColumnType(column, rows) === "number");
  if ((!hint && columns.length !== 2) || !label || !value || label === value) return null;
  const points = rows.flatMap((row) => {
    const amount = asChartNumber(row[value]);
    const category = row[label];
    if (amount === null || category == null || typeof category === "object") return [];
    if (type === "line" && asChartDate(category) === null) return [];
    return [{ label: String(category), value: amount }];
  });
  if (!points.length || (type === "bar" && points.length > 20)) return null;
  if (type === "line") {
    points.sort((a, b) => asChartDate(a.label)! - asChartDate(b.label)!);
  }
  return { type, title: value + " by " + label, points };
}
