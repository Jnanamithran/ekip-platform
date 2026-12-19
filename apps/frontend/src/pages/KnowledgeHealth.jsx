import { useEffect, useState } from "react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import StatusBanner from "../components/ui/StatusBanner";
import DocumentPreview from "../components/documents/DocumentPreview";
import DocumentVersions from "../components/documents/DocumentVersions";
import KnowledgeGaps from "./KnowledgeGaps";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";

export default function KnowledgeHealth() {
  const { user } = useAuth();
  const canPreview = hasPermission(user, "documents:search");
  const [pages, setPages] = useState([""]);
  const [preview, setPreview] = useState(null);
  const [reviewDocument, setReviewDocument] = useState(null);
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
      <h2 className="font-semibold text-content">Document findings</h2>
      <p className="text-xs text-secondary">
        An indexed edition is stale after {report.stale_days} days. Duplicates have matching file content.
      </p>
      {report.documents.length ? report.documents.map((doc) => (
        <Card key={doc.id} className="space-y-1 p-4 text-sm">
          <h2 className="break-all font-medium text-content">{doc.filename}</h2>
          <p className="text-xs text-secondary">Edition {doc.edition} | Owner {doc.owner}</p>
          <div className="flex flex-wrap gap-2">
            <Badge tone={{ verified: "success", expired: "warning", unverified: "neutral" }[doc.review.status]}>
              {{ verified: "Verified", expired: "Review expired", unverified: "Unverified" }[doc.review.status]}
            </Badge>
            {doc.stale && <Badge tone="warning">Stale edition</Badge>}
            {doc.duplicate_copies && <Badge tone="warning">{doc.duplicate_copies} accessible copies</Badge>}
          </div>
          <p className="text-xs text-muted">Edition date {doc.published_at.slice(0, 10)}</p>
          {doc.review.review_by && <p className="text-xs text-muted">Review by {doc.review.review_by.slice(0, 10)} UTC</p>}
          {canPreview && (
            <Button variant="ghost" size="sm" onClick={() => setReviewDocument(doc)}>Review edition</Button>
          )}
        </Card>
      )) : <p className="text-sm text-muted">No documents in your review scope.</p>}
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={pages.length < 2}
          onClick={() => paginate(pages.slice(0, -1))}>Previous</Button>
        <Button variant="secondary" size="sm" disabled={!report.next_cursor}
          onClick={() => paginate([...pages, report.next_cursor])}>Next</Button>
      </div>
      {canPreview && (
        <>
          <h2 className="pt-4 font-semibold text-content">Recorded conflicts</h2>
          <p className="text-xs text-secondary">
            Evidence from the most recent 100 conflict reports in the last {report.conflict_days} days.
          </p>
          {report.conflicts.length ? report.conflicts.map((conflict) => (
            <Card key={conflict.id} className="space-y-2 p-4 text-sm">
              <time className="text-xs text-muted" dateTime={conflict.created_at}>
                {new Date(conflict.created_at).toLocaleString()}
              </time>
              {conflict.sources.map((source, index) => (
                <div key={source.id + "-" + index} className="rounded-md border border-line p-2.5">
                  <button type="button" className="break-all text-left font-medium text-accent underline"
                    onClick={() => setPreview(source)}>{source.filename}</button>
                  <p className="text-xs text-muted">Edition {source.edition} | Owner {source.owner}</p>
                  {source.excerpt && <blockquote className="mt-1 text-secondary">{source.excerpt}</blockquote>}
                </div>
              ))}
            </Card>
          )) : <p className="text-sm text-muted">No current conflicts found in your review scope.</p>}
        </>
      )}
      <h2 className="pt-4 font-semibold text-content">Unanswered questions</h2>
      <KnowledgeGaps embedded />
      {preview && <DocumentPreview documentId={preview.id} filename={preview.filename}
        fileType={preview.file_type} onClose={() => setPreview(null)} />}
      {reviewDocument && <DocumentVersions document={reviewDocument} options={[]} canEdit={false}
        onClose={() => {
          setReviewDocument(null);
          paginate([...pages]);
        }} />}
    </div>
  );
}
