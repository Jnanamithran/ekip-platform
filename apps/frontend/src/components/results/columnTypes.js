const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const CANONICAL_NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** @param {unknown} value */
export function asChartNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && CANONICAL_NUMBER.test(value) && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/** @param {unknown} value */
export function asChartDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return null;
  const date = new Date(value);
  const day = new Date(value.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(day.getTime())) return null;
  return day.toISOString().slice(0, 10) === value.slice(0, 10) ? date.getTime() : null;
}

/** @param {string} column @param {ReadonlyArray<Record<string, unknown>>} rows */
export function detectColumnType(column, rows) {
  const values = rows.map((row) => row[column]).filter((value) => value != null);
  if (!values.length) return "unknown";
  if (values.every((value) => asChartNumber(value) !== null)) return "number";
  if (values.every((value) => asChartDate(value) !== null)) return "date";
  if (values.every((value) => typeof value === "string" || typeof value === "boolean")) return "category";
  return "unknown";
}
