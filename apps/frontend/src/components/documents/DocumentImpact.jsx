import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../../lib/apiClient";
import Badge from "../ui/Badge";
import StatusBanner from "../ui/StatusBanner";

const labels = {
  older_edition: "Cites an older edition",
  unknown_edition: "Cited edition unavailable",
  current_edition: "Cites this edition",
};

export default function DocumentImpact({ documentId }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/ai/documents/" + encodeURIComponent(documentId) + "/impact", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReport(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [documentId]);

  if (error) return <StatusBanner tone="error" message={error} className="mt-2" />;
  if (!report) return <p className="mt-2 text-xs text-muted" role="status">Loading citation relationships</p>;
  return (
    <section className="mt-2 space-y-2 rounded-lg border border-line p-3 text-sm text-secondary">
      <h3 className="font-semibold text-content">Answers citing this document</h3>
      {report.answers.length ? (
        <ul className="max-h-40 space-y-2 overflow-auto">
          {report.answers.map((entry) => (
            <li key={entry.id} className="space-y-1">
              <Link className="block break-words text-accent underline"
                to={"/app/ask?thread=" + encodeURIComponent(entry.conversation_id)}>
                {entry.question}
              </Link>
              <Badge tone={entry.state === "older_edition" ? "warning" : "neutral"}>{labels[entry.state]}</Badge>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">No visible answers cite this edition or its recorded predecessor.</p>}
      <h3 className="font-semibold text-content">Documents cited alongside it</h3>
      {report.related.length ? (
        <ul className="list-disc pl-4 text-xs">
          {report.related.map((doc) => (
            <li className="break-words" key={doc.id}>
              {doc.filename} | {doc.co_citations} {doc.co_citations === 1 ? "answer" : "answers"}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">No visible co-citations.</p>}
      <h3 className="font-semibold text-content">Team assistants using this document</h3>
      {report.assistants?.length ? (
        <ul className="list-disc pl-4 text-xs">
          {report.assistants.map(({ id, name }) => (
            <li key={id}>
              <Link className="text-accent underline" to={"/app/assistants?id=" + encodeURIComponent(id)}>{name}</Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">No visible assistant depends on this document.</p>}
      <p className="text-xs text-muted">Based on up to 100 recent answers in your own or shared conversations.</p>
    </section>
  );
}
