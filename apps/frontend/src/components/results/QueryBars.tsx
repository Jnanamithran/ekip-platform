export type ChartPoint = { label: string; value: number };

export default function QueryBars({ data, title }: { data: ChartPoint[]; title: string }) {
  const high = Math.max(0, ...data.map(({ value }) => value));
  const low = Math.min(0, ...data.map(({ value }) => value));
  const magnitude = Math.max(high, -low, 1);
  const baseline = high === 0 && low === 0 ? 0 : -low / magnitude / (high / magnitude - low / magnitude) * 100;
  return (
    <div
      className="mt-4 flex min-w-0 gap-2 overflow-x-auto pb-2 sm:gap-4"
      role="img"
      aria-label={title + ": " + data.map(({ label, value }) => label + " " + value).join(", ")}
    >
      {data.map(({ label, value }, index) => {
        const extent = high === 0 && low === 0 ? 0 : Math.abs(value / magnitude) / (high / magnitude - low / magnitude) * 100;
        return (
          <div key={index} className="flex min-w-12 flex-1 flex-col items-center gap-1">
            <span className="font-mono text-xs tabular-nums text-muted">{value}</span>
            <div className="relative h-32 w-full">
              <div className="absolute inset-x-0 border-t border-line" style={{ bottom: baseline + "%" }} />
              <div
                className="absolute inset-x-1/4 rounded-sm bg-accent"
                style={{ bottom: (value >= 0 ? baseline : baseline - extent) + "%", height: extent + "%" }}
              />
            </div>
            <span className="max-w-full truncate text-xs text-muted" title={label}>{label}</span>
          </div>
        );
      })}
    </div>
  );
}
