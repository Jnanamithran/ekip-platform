import { useCallback, useEffect, useState } from "react";
import Badge from "../components/ui/Badge";
import Card from "../components/ui/Card";
import StatusBanner from "../components/ui/StatusBanner";
import PageTransition from "../components/motion/PageTransition";
import { getKnowledgeGaps } from "../lib/apiClient";

export default function KnowledgeGaps({ embedded = false }) {
  const [result, setResult] = useState({ clusters: [], inputs_scanned: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    let active = true;
    getKnowledgeGaps()
      .then((data) => {
        if (active) setResult(data);
      })
      .catch((err) => {
        if (active) setError(err.message || "Could not load unanswered questions.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const content = (
    <div className="page-stack max-w-5xl">
      {!embedded && (
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Knowledge gaps</h1>
          <p className="text-sm text-secondary">
            Unanswered questions from the last 90 days, grouped by matching wording.
          </p>
        </div>
      )}
      <p className="text-xs text-muted">
        Scanned <span className="font-mono text-content">{result.inputs_scanned}</span> authorized workspace question records. Sample inputs help identify missing sources.
      </p>
      {error && <StatusBanner tone="error" message={error} onRetry={load} />}
      {loading && <p role="status" className="text-sm text-muted">Loading knowledge gaps…</p>}
      {!loading && !error && !result.clusters.length && (
        <Card className="p-5 text-sm text-muted">
          No unanswered questions found in this period.
        </Card>
      )}
      {result.clusters.map((cluster) => (
        <Card key={cluster.key} className="flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-content">{cluster.topic}</h2>
            <Badge tone={cluster.recurring ? "warning" : "neutral"}>
              {cluster.count} unanswered {cluster.count === 1 ? "time" : "times"}
            </Badge>
          </div>
          <p className="font-mono text-[11px] text-muted">
            {cluster.recurring ? "Repeated topic" : "Single unanswered question"} · First{" "}
            {new Date(cluster.first_seen).toLocaleDateString()} · Latest{" "}
            {new Date(cluster.last_seen).toLocaleDateString()}
          </p>
          <details>
            <summary className="cursor-pointer text-xs font-medium text-secondary hover:text-content">
              Review sample questions ({cluster.inputs.length})
            </summary>
            <ul className="mt-2.5 flex flex-col gap-2 border-l border-line pl-4">
              {cluster.inputs.map((input) => (
                <li key={input.id} className="text-sm text-content">
                  <p>{input.question}</p>
                  <time className="font-mono text-[11px] text-muted" dateTime={input.created_at}>
                    {new Date(input.created_at).toLocaleString()}
                  </time>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      ))}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
