import assert from "node:assert/strict";
import { test } from "node:test";
import { asChartDate, detectColumnType } from "../src/components/results/columnTypes.js";

const rows = (...values) => values.map((value) => ({ value }));
test("detects numeric cells and canonical PostgreSQL decimal strings", () => {
  assert.equal(detectColumnType("value", rows(0, 12, null, "-3.25")), "number");
  assert.equal(detectColumnType("value", rows("001", "002")), "category");
});
test("requires valid ISO dates and checks every row", () => {
  assert.equal(detectColumnType("value", rows("2026-12-09", "2026-12-10T09:30:00Z", null)), "date");
  assert.equal(asChartDate("2026-02-30"), null);
  assert.equal(detectColumnType("value", rows("2026-12-09", "unknown")), "category");
});
test("detects categories and leaves missing or unsupported values unclassified", () => {
  assert.equal(detectColumnType("value", rows("North", "South")), "category");
  assert.equal(detectColumnType("value", rows(true, false)), "category");
  assert.equal(detectColumnType("value", rows(null, undefined)), "unknown");
  assert.equal(detectColumnType("value", rows(1, { x: "y" })), "unknown");
});
