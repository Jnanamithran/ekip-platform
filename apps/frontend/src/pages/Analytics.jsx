import { useCallback, useEffect, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Card from "../components/ui/Card";
import StatusBanner from "../components/ui/StatusBanner";
import UsageAnalytics from "../components/dashboard/UsageAnalytics";
import QueryActivityChart from "../components/dashboard/QueryActivityChart";
import { getRetrievalAnalytics } from "../lib/apiClient";

function RetrievalTraceMetrics() {
  const [data, setData] = useState([]);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    let active = true;
    getRetrievalAnalytics()
      .then((result) => {
        if (active) setData(result.data || []);
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const total = data.reduce((sum, day) => sum + day.count, 0);
  const averageLatency = total
    ? Math.round(data.reduce((sum, day) => sum + day.latency_ms, 0) / total)
    : 0;
  const promptTokens = data.reduce((sum, day) => sum + (day.prompt_tokens || 0), 0);
  const outputTokens = data.reduce((sum, day) => sum + (day.output_tokens || 0), 0);

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-line bg-rail px-5 py-3.5">
        <h2 className="text-sm font-semibold text-content">Retrieval traces</h2>
        <p className="mt-0.5 text-xs text-secondary">
          Last seven days, within your analytics access scope.
        </p>
      </div>
      <div className="p-5">
        {error ? (
          <StatusBanner
            tone="error"
            title="Failed to load trace metrics"
            message={error}
            onRetry={load}
          />
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Queries", value: total.toLocaleString() },
                { label: "Average latency", value: `${averageLatency} ms` },
                { label: "Prompt tokens", value: promptTokens.toLocaleString() },
                { label: "Output tokens", value: outputTokens.toLocaleString() },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-line bg-rail/60 p-3.5">
                  <dt className="text-[11px] font-medium uppercase tracking-wider text-muted">
                    {item.label}
                  </dt>
                  <dd className="mt-1 font-mono text-xl font-semibold tabular-nums text-content">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-line bg-rail text-[11px] uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-3.5 py-2.5 font-medium">Date (UTC)</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">Queries</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">Avg latency</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">Prompt tokens</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">Output tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono text-xs tabular-nums">
                  {data.map((day) => (
                    <tr key={day.date} className="transition-colors hover:bg-subtle/60">
                      <td className="px-3.5 py-2.5 text-content">{day.date}</td>
                      <td className="px-3.5 py-2.5 text-right text-content">{day.count}</td>
                      <td className="px-3.5 py-2.5 text-right text-secondary">
                        {day.avg_latency_ms} ms
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-secondary">
                        {day.prompt_tokens?.toLocaleString() ?? "—"}
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-secondary">
                        {day.output_tokens?.toLocaleString() ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export default function Analytics({ embedded = false }) {
  const content = (
    <div className="page-stack max-w-5xl">
      {!embedded && (
        <header className="page-heading border-b border-line pb-4">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Analytics</h1>
          <p className="text-sm text-secondary">
            Organization search activity over the last seven days.
          </p>
        </header>
      )}
      <QueryActivityChart />
      <UsageAnalytics />
      <RetrievalTraceMetrics />
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
