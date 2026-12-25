const CHART_REQUEST_RE = /\b(chart|graph|plot|bar\s+chart|line\s+chart|pie\s+chart|visuali[sz]e|diagram)\b/i;

export function wantsChart(question) {
  return typeof question === "string" && CHART_REQUEST_RE.test(question);
}

function chartTypeFor(question) {
  if (/\bpie\b/i.test(question || "")) return "pie";
  if (/\bline\b|\btrend\b|\bover\s+time\b/i.test(question || "")) return "line";
  return "bar";
}

function parseNumber(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[,$\s€£¥]/g, "").trim();
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)([kKmMbB])?$/);
  if (!match) return null;
  let value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const suffix = match[2]?.toLowerCase();
  if (suffix === "k") value *= 1_000;
  else if (suffix === "m") value *= 1_000_000;
  else if (suffix === "b") value *= 1_000_000_000;
  return value;
}

function pointsFromMarkdownTable(text) {
  const lines = (text || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("|"));
  if (lines.length < 3) return [];
  const rows = lines
    .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  if (rows.length < 2) return [];
  const points = [];
  for (const row of rows.slice(1)) {
    if (row.length < 2) continue;
    const label = row[0].replace(/\*\*/g, "").trim();
    const num = row.slice(1).map(parseNumber).find((n) => n !== null);
    if (label && num !== undefined && num !== null) {
      points.push({ label, value: num });
    }
  }
  return points;
}

function pointsFromBullets(text) {
  const points = [];
  for (const line of (text || "").split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\*{0,2}([^:*[\]]+?)\*{0,2}:\s*\$?(-?\d[\d,.]*(?:\.\d+)?[kKmMbB]?)\b/);
    if (!m) continue;
    const label = m[1].trim();
    const value = parseNumber(m[2]);
    if (label && value !== null) {
      points.push({ label, value });
    }
  }
  return points;
}

export function extractChartFromAnswer(answer, question = "") {
  const tablePoints = pointsFromMarkdownTable(answer);
  const points = tablePoints.length >= 2 ? tablePoints : pointsFromBullets(answer);
  if (points.length < 2) return null;
  return {
    title: "Chart from document data",
    type: chartTypeFor(question),
    points: points.slice(0, 20),
  };
}
