export type SqlCell = null | boolean | number | string | SqlCell[] | { [key: string]: SqlCell };
export type SqlRow = Record<string, SqlCell>;
export type ChartType = "bar" | "line" | "pie";

export interface SqlResult {
  sql: string | null;
  summary: string;
  columns: string[];
  rows: SqlRow[];
  row_count: number;
  truncated: boolean;
  chart_hint: { type: ChartType; label_column: string; value_column: string } | null;
}
