const shades = [
  "var(--text-primary)",
  "var(--accent)",
  "var(--success)",
  "var(--warning)",
  "var(--danger)",
  "color-mix(in srgb, var(--text-primary) 42%, var(--bg-surface))",
];
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export default function ResultPie({ data, title }) {
  const total = data.reduce((sum, point) => sum + point.value, 0) || 1;
  const stops = data.reduce((acc, { value }, index) => {
    const start = index === 0 ? 0 : acc[index - 1].end;
    const end = index === data.length - 1 ? 100 : Math.min(100, start + (value / total) * 100);
    return [...acc, { start, end, color: shades[index % shades.length] }];
  }, []);

  return (
    <div className="mt-4 flex flex-wrap items-center gap-5">
      <svg
        viewBox="0 0 100 100"
        className="aspect-square w-36 max-w-full rounded-full border border-line"
        role="img"
        aria-label={
          title +
          ": " +
          data.map(({ label, value }) => label + " " + percentage.format(value / total)).join(", ")
        }
      >
        <circle cx="50" cy="50" r="50" fill="var(--bg-subtle)" />
        {stops.map(({ start, end, color }, index) => end > start && (
          <circle key={index} cx="50" cy="50" r="25" pathLength="100" fill="none" stroke={color} strokeWidth="50"
            strokeDasharray={(end - start) + " 100"} strokeDashoffset={-start} transform="rotate(-90 50 50)" />
        ))}
      </svg>
      <ul className="min-w-0 space-y-2 text-sm">
        {data.map(({ label, value }, index) => (
          <li key={label} className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: shades[index % shades.length] }}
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
