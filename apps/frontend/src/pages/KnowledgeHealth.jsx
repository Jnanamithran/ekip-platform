import { useEffect, useState } from "react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import StatusBanner from "../components/ui/StatusBanner";

export default function KnowledgeHealth() {
  const [pages, setPages] = useState([""]);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/knowledge/health?after=" + encodeURIComponent(pages.at(-1)), { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReport(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [pages]);

  function paginate(next) {
    setReport(null);
    setError("");
    setPages(next);
  }

  if (error) return <StatusBanner tone="error" message={error} />;
  if (!report) return <p className="text-sm text-muted" role="status">Loading knowledge health</p>;

  return (
    <div className="space-y-3">
      {report.documents.length ? report.documents.map((doc) => (
        <Card key={doc.id} className="space-y-1 p-4 text-sm">
          <h2 className="break-all font-medium text-content">{doc.filename}</h2>
          <p className="text-xs text-secondary">Edition {doc.edition} | Owner {doc.owner}</p>
          <Badge tone={{ verified: "success", expired: "warning", unverified: "neutral" }[doc.review.status]}>
            {{ verified: "Verified", expired: "Review expired", unverified: "Unverified" }[doc.review.status]}
          </Badge>
          {doc.review.review_by && <p className="text-xs text-muted">Review by {doc.review.review_by.slice(0, 10)} UTC</p>}
        </Card>
      )) : <p className="text-sm text-muted">No documents in your review scope.</p>}
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={pages.length < 2}
          onClick={() => paginate(pages.slice(0, -1))}>Previous</Button>
        <Button variant="secondary" size="sm" disabled={!report.next_cursor}
          onClick={() => paginate([...pages, report.next_cursor])}>Next</Button>
      </div>
    </div>
  );
}
