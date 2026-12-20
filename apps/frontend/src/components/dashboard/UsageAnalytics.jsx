import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Card from "../ui/Card";

export default function UsageAnalytics() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/admin/analytics/usage", { signal: controller.signal })
      .then(setData)
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, []);

  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold text-content">Question usage</h2>
      <p className="mt-1 text-xs text-secondary">Completed questions in the past seven days.</p>
      {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
      {!error && !data && <p className="mt-3 text-sm text-muted">Loading usage?</p>}
      {data && (data.usage.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No questions in this period.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-secondary">
              <tr>
                <th scope="col" className="p-2">Role</th><th scope="col" className="p-2">Questions</th>
                <th scope="col" className="p-2">Unanswered</th><th scope="col" className="p-2">Average latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.usage.map((row) => (
                <tr key={row.role_id ?? "unknown"}>
                  <td className="p-2">{row.role}</td><td className="p-2">{row.count}</td>
                  <td className="p-2">{Math.round(100 * row.unanswered / row.count)}%</td>
                  <td className="p-2">{row.average_latency_ms == null ? "Unavailable" : row.average_latency_ms + " ms"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {data?.top_queries?.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-semibold text-content">Most repeated questions</h3>
          <ul className="mt-2 space-y-1 text-xs text-secondary">
            {data.top_queries.map((row) => <li key={row.question}>{row.question} ({row.count})</li>)}
          </ul>
        </div>
      )}
    </Card>
  );
}
