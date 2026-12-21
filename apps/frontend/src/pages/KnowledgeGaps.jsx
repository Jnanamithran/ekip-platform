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

  const recurringCount = result.clusters.filter((c) => c.recurring).length;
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

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: "Questions scanned", value: result.inputs_scanned },
          { label: "Gap topics", value: result.clusters.length },
          { label: "Recurring topics", value: recurringCount },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-line bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0/4%)]">
            <dt className="text-xs font-medium text-muted">{stat.label}</dt>
            <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-content">{stat.value}</dd>
          </div>
        ))}
      </dl>

      {error && <StatusBanner tone="error" message={error} onRetry={load} />}
      {loading && <p role="status" className="text-sm text-muted">Loading knowledge gaps…</p>}
      {!loading && !error && !result.clusters.length && (
        <Card className="p-8 text-center">
          <p className="text-sm font-medium text-content">No unanswered questions found</p>
          <p className="mt-1 text-xs text-muted">Your knowledge base covered all authorized queries in this 90-day window.</p>
        </Card>
      )}
      <div className="grid gap-3">
        {result.clusters.map((cluster) => (
          <Card key={cluster.key} className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-content">{cluster.topic}</h2>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {cluster.recurring ? "Repeated topic" : "Single occurrence"} · First{" "}
                  {new Date(cluster.first_seen).toLocaleDateString()} · Latest{" "}
                  {new Date(cluster.last_seen).toLocaleDateString()}
                </p>
              </div>
              <Badge tone={cluster.recurring ? "warning" : "neutral"}>
                {cluster.count} unanswered {cluster.count === 1 ? "time" : "times"}
              </Badge>
            </div>
            <details className="rounded-lg border border-line bg-rail/60 px-3.5 py-2.5">
              <summary className="cursor-pointer text-xs font-medium text-secondary hover:text-content">
                Review sample questions ({cluster.inputs.length})
              </summary>
              <ul className="mt-3 flex flex-col gap-2.5 border-t border-line pt-3">
                {cluster.inputs.map((input) => (
                  <li key={input.id} className="flex flex-col gap-0.5 text-sm text-content">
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
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
