import { useEffect, useState } from "react";
import Card from "../components/ui/Card";
import PageTransition from "../components/motion/PageTransition";
import { getKnowledgeGaps } from "../lib/apiClient";

export default function KnowledgeGaps() {
  const [result, setResult] = useState({ clusters: [], inputs_scanned: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getKnowledgeGaps()
      .then((data) => { if (active) setResult(data); })
      .catch((err) => { if (active) setError(err.message || "Could not load unanswered questions."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Knowledge gaps</h1>
        <p className="text-sm text-muted">Unanswered questions from the last 90 days, grouped by matching wording.</p>
      </div>
      <p className="text-xs text-muted">Scanned {result.inputs_scanned} authorized workspace question records. Sample inputs help identify missing sources; answer text and citations are not included.</p>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      {loading && <p role="status" className="text-sm text-muted">Loading knowledge gaps.</p>}
      {!loading && !error && !result.clusters.length && (
        <Card className="p-5 text-sm text-muted">No unanswered questions found in this period.</Card>
      )}
      {result.clusters.map((cluster) => (
        <Card key={cluster.key} className="flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-content">{cluster.topic}</h2>
            <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
              {cluster.count} unanswered {cluster.count === 1 ? "time" : "times"}
            </span>
          </div>
          <p className="text-xs text-muted">
            {cluster.recurring ? "Repeated topic" : "Single unanswered question"} · First {new Date(cluster.first_seen).toLocaleDateString()} · Latest {new Date(cluster.last_seen).toLocaleDateString()}
          </p>
          <details>
            <summary className="cursor-pointer text-sm text-muted">Review sample questions</summary>
            <ul className="mt-2 flex flex-col gap-2 border-l border-line pl-4">
              {cluster.inputs.map((input) => (
                <li key={input.id} className="text-sm text-content">
                  <p>{input.question}</p>
                  <time className="text-xs text-muted" dateTime={input.created_at}>{new Date(input.created_at).toLocaleString()}</time>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      ))}
    </PageTransition>
  );
}
