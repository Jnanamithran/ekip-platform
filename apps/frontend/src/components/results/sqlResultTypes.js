/** @typedef {null | boolean | number | string | SqlArray | SqlObject} SqlCell */
/** @typedef {SqlCell[]} SqlArray */
/** @typedef {{ [key: string]: SqlCell }} SqlObject */
/** @typedef {Object<string, SqlCell>} SqlRow */
/** @typedef {"bar" | "line" | "pie"} ChartType */

/**
 * @typedef {object} SqlResult
 * @property {string | null} sql
 * @property {string} summary
 * @property {string[]} columns
 * @property {SqlRow[]} rows
 * @property {number} row_count
 * @property {boolean} truncated
 * @property {{ type: ChartType, label_column: string, value_column: string } | null} chart_hint
 */

export {};
