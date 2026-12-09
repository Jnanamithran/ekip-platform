import { asChartNumber, detectColumnType } from "./columnTypes";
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
  const label = hint?.label_column ?? columns.find((column) => detectColumnType(column, rows) === "category");
  const value = hint?.value_column ?? columns.find((column) => detectColumnType(column, rows) === "number");
  if ((!hint && columns.length !== 2) || !label || !value || label === value) return null;
  const points = rows.flatMap((row) => {
    const amount = asChartNumber(row[value]);
    const category = row[label];
    if (amount === null || category == null || typeof category === "object") return [];
    return [{ label: String(category), value: amount }];
  });
  if (!points.length || points.length > 20) return null;
  return { type: hint?.type ?? "bar", title: value + " by " + label, points };
}
