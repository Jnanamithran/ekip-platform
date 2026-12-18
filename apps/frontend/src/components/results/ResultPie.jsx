const colors = ["#e4572e", "#10b981", "#f59e0b", "#787873", "#3b82f6", "#c94621"];
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export default function ResultPie({ data, title }) {
  const total = data.reduce((sum, point) => sum + point.value, 0) || 1;
  const stops = data.reduce((acc, { value }, index) => {
    const start = index === 0 ? 0 : acc[index - 1].end;
    const end = index === data.length - 1 ? 100 : Math.min(100, start + (value / total) * 100);
    return [...acc, { start, end, color: colors[index % colors.length] }];
  }, []);

  const gradient = stops
    .map((s) => `${s.color} ${s.start}% ${s.end}%`)
    .join(", ");

  return (
    <div className="mt-4 flex flex-wrap items-center gap-5">
      <div
        className="aspect-square w-36 max-w-full rounded-full border border-line"
        role="img"
        aria-label={
          title +
          ": " +
          data.map(({ label, value }) => label + " " + percentage.format(value / total)).join(", ")
        }
        style={{ background: `conic-gradient(${gradient})` }}
      />
      <ul className="min-w-0 space-y-2 text-sm">
        {data.map(({ label, value }, index) => (
          <li key={label} className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: colors[index % colors.length] }}
            />
            <span className="wrap-anywhere text-content">
              {label} · <span className="font-mono text-xs text-muted">{percentage.format(value / total)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
