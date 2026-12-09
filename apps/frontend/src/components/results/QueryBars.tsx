export type ChartPoint = { label: string; value: number };

export default function QueryBars({ data, title }: { data: ChartPoint[]; title: string }) {
  const maximum = Math.max(1, ...data.map(({ value }) => value));
  return (
    <div
      className="mt-4 flex h-44 items-end gap-2 border-b border-line pb-2 sm:gap-4"
      role="img"
      aria-label={title + ": " + data.map(({ label, value }) => label + " " + value).join(", ")}
    >
      {data.map(({ label, value }, index) => (
        <div key={index} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="font-mono text-xs tabular-nums text-muted">{value}</span>
          <div
            className="w-full max-w-12 rounded-t-md bg-accent"
            style={{ height: value / maximum * 80 + "%", minHeight: value > 0 ? 4 : 2, opacity: value ? 1 : 0.3 }}
          />
          <span className="max-w-full truncate text-xs text-muted" title={label}>{label}</span>
        </div>
      ))}
    </div>
  );
}
