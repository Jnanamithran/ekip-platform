import { useEffect, useRef } from "react";
import { asChartDate } from "./columnTypes";
import type { ChartPoint } from "./QueryBars";

export default function ResultLine({ data, title }: { data: ChartPoint[]; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const keys = data.map(({ label }) => asChartDate(label)!);
    const first = keys[0];
    const last = keys[keys.length - 1];
    const values = data.map(({ value }) => value);
    const floor = Math.min(...values);
    const ceiling = Math.max(...values);
    const measure = Math.max(1, Math.abs(ceiling), Math.abs(floor));
    const range = ceiling / measure - floor / measure || 1;

    function draw() {
      if (!element) return;
      const width = element.clientWidth;
      const height = element.clientHeight;
      const scale = window.devicePixelRatio || 1;
      element.width = Math.max(1, Math.round(width * scale));
      element.height = Math.max(1, Math.round(height * scale));
      const ctx = element.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      const inset = 8;
      const x = (index: number) => first === last ? width / 2 : inset + (keys[index] - first) / (last - first) * (width - inset * 2);
      const y = (value: number) => floor === ceiling ? height / 2 : height - inset - (value / measure - floor / measure) / range * (height - inset * 2);
      ctx.strokeStyle = getComputedStyle(element).color;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 2;
      ctx.beginPath();
      data.forEach(({ value }, index) => {
        if (index === 0) ctx.moveTo(x(index), y(value));
        else ctx.lineTo(x(index), y(value));
      });
      ctx.stroke();
      data.forEach(({ value }, index) => {
        ctx.beginPath();
        ctx.arc(x(index), y(value), 3, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    const observer = new ResizeObserver(draw);
    observer.observe(element);
    draw();
    return () => observer.disconnect();
  }, [data]);

  const values = data.map(({ value }) => value);
  return (
    <div className="mt-3 min-w-0 text-xs text-muted">
      <span>{Math.max(...values)}</span>
      <canvas ref={canvas} className="block h-40 w-full min-w-0 border-l border-b border-line text-accent"
        role="img" aria-label={title + ": " + data.map(({ label, value }) => label + " " + value).join(", ")} />
      <span>{Math.min(...values)}</span>
      <div className="flex flex-wrap justify-between gap-2">
        <span>{data[0].label}</span><span>{data[data.length - 1].label}</span>
      </div>
    </div>
  );
}
