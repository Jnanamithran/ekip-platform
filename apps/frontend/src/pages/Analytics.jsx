import PageTransition from "../components/motion/PageTransition";
import Card from "../components/ui/Card";
import QueryActivityChart from "../components/dashboard/QueryActivityChart";
import { useEffect, useState } from "react";
import { getRetrievalAnalytics } from "../lib/apiClient";

function RetrievalTraceMetrics() {
  const [data, setData] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getRetrievalAnalytics()
      .then((result) => { if (active) setData(result.data || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, []);

  const total = data.reduce((sum, day) => sum + day.count, 0);
  const averageLatency = total
    ? Math.round(data.reduce((sum, day) => sum + day.latency_ms, 0) / total)
    : 0;
  const promptTokens = data.reduce((sum, day) => sum + (day.prompt_tokens || 0), 0);
  const outputTokens = data.reduce((sum, day) => sum + (day.output_tokens || 0), 0);

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold text-content">Retrieval traces</h2>
      <p className="mt-1 text-sm text-muted">Last seven days, within your analytics access scope.</p>
      {error ? <p role="alert" className="mt-3 text-sm text-danger">Failed to load trace metrics: {error}</p> : (
        <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-4">
            <div><dt className="text-xs text-muted">Queries</dt><dd className="text-lg font-semibold">{total}</dd></div>
            <div><dt className="text-xs text-muted">Average latency</dt><dd className="text-lg font-semibold">{averageLatency} ms</dd></div>
            <div><dt className="text-xs text-muted">Prompt tokens</dt><dd className="text-lg font-semibold">{promptTokens.toLocaleString()}</dd></div>
            <div><dt className="text-xs text-muted">Output tokens</dt><dd className="text-lg font-semibold">{outputTokens.toLocaleString()}</dd></div>
          </dl>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line text-xs text-muted"><th className="py-2">Date (UTC)</th><th>Queries</th><th>Avg latency</th><th>Prompt tokens</th><th>Output tokens</th></tr></thead>
              <tbody>{data.map((day) => (
                <tr key={day.date} className="border-b border-line last:border-0">
                  <td className="py-2">{day.date}</td><td>{day.count}</td><td>{day.avg_latency_ms} ms</td>
                  <td>{day.prompt_tokens?.toLocaleString() ?? "—"}</td><td>{day.output_tokens?.toLocaleString() ?? "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

export default function Analytics() {
  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Analytics</h1>
        <p className="text-sm text-muted">Organization search activity over the last seven days.</p>
      </div>
      <QueryActivityChart />
      <RetrievalTraceMetrics />
    </PageTransition>
  );
}
