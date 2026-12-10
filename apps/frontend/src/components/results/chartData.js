import { asChartDate, asChartNumber, detectColumnType } from "./columnTypes.js";

/**
 * @typedef {{ label: string, value: number }} ChartPoint
 * @typedef {object} ChartData
 * @property {import("./sqlResultTypes.js").ChartType} type
 * @property {string} title
 * @property {ChartPoint[]} points
 */

/**
 * @param {import("./sqlResultTypes.js").SqlResult} result
 * @returns {ChartData | null}
 */
export function getChartData(result) {
  if (!result.rows.length) return null;
  const { columns, rows, chart_hint: hint } = result;
  const dateColumn = columns.find((column) => detectColumnType(column, rows) === "date");
  let type = hint?.type ?? (dateColumn ? "line" : "bar");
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
  if (!hint && type === "bar" && /(?:^|_)(?:share|proportion|percentage|percent|pct)(?:_|$)/i.test(value)) {
    const total = points.reduce((sum, point) => sum + point.value, 0);
    if (points.every((point) => point.value >= 0) && (Math.abs(total - 1) <= 0.005 || Math.abs(total - 100) <= 1)) {
      type = "pie";
    }
  }
  if (!points.length || (type === "bar" && points.length > 20)) return null;
  if (type === "pie") {
    if (points.some(({ value: amount }) => amount < 0)) return null;
    const totals = new Map();
    for (const point of points) {
      totals.set(point.label, (totals.get(point.label) ?? 0) + point.value);
    }
    const ranked = [...totals].map(([label, value]) => ({ label, value }))
      .filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
    const total = ranked.reduce((sum, point) => sum + point.value, 0);
    if (!Number.isFinite(total) || total === 0) return null;

    if (ranked.length > 6) {
      const named = ranked.filter(({ label }) => label.toLowerCase() !== "other").slice(0, 5);
      const kept = new Set(named.map(({ label }) => label));
      const remainder = ranked.filter(({ label }) => !kept.has(label))
        .reduce((sum, point) => sum + point.value, 0);
      return { type, title: value + " by " + label, points: [...named, { label: "Other", value: remainder }] };
    }
    return { type, title: value + " by " + label, points: ranked };
  }
  if (type === "line") {
    points.sort((a, b) => asChartDate(a.label) - asChartDate(b.label));
  }
  return { type, title: value + " by " + label, points };
}
