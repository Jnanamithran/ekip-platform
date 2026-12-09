import type { ChartPoint } from "./QueryBars";

const colors = ["#2563eb", "#0f766e", "#9333ea", "#b45309", "#db2777", "#64748b"];
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export default function ResultPie({ data, title }: { data: ChartPoint[]; title: string }) {
  const total = data.reduce((sum, point) => sum + point.value, 0);
  let cursor = 0;
  const stops = data.map(({ value }, index) => {
    const start = cursor;
    cursor = Math.min(100, cursor + value / total * 100);
    return colors[index] + " " + start + "% " + (index === data.length - 1 ? 100 : cursor) + "%";
  });

  return (
    <div className="mt-4 flex flex-wrap items-center gap-5">
      <div
        className="aspect-square w-36 max-w-full rounded-full"
        role="img"
        aria-label={title + ": " + data.map(({ label, value }) => label + " " + percentage.format(value / total)).join(", ")}
        style={{ background: "conic-gradient(" + stops.join(", ") + ")" }}
      />
      <ul className="min-w-0 space-y-2 text-sm">
        {data.map(({ label, value }, index) => (
          <li key={label} className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ backgroundColor: colors[index] }} />
            <span className="wrap-anywhere">{label} · {percentage.format(value / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
