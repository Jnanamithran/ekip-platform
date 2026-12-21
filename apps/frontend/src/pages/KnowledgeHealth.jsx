import { useEffect, useState } from "react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import StatusBanner from "../components/ui/StatusBanner";
import DocumentPreview from "../components/documents/DocumentPreview";
import DocumentVersions from "../components/documents/DocumentVersions";
import Modal from "../components/ui/Modal";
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

  const verifiedCount = report.documents.filter((d) => d.review.status === "verified").length;
  const staleCount = report.documents.filter((d) => d.stale).length;
  const duplicateCount = report.documents.filter((d) => d.duplicate_copies).length;

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Documents on page", value: report.documents.length },
          { label: "Verified", value: verifiedCount },
          { label: "Stale editions", value: staleCount },
          { label: "Duplicate groups", value: duplicateCount },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-line bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgb(0_0_0/4%)]">
            <dt className="text-xs font-medium text-muted">{item.label}</dt>
            <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-content">{item.value}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-content">Document findings</h2>
          <p className="mt-0.5 text-xs text-secondary">
            An indexed edition is stale after {report.stale_days} days. Duplicates have matching file content.
          </p>
        </div>
        {report.documents.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {report.documents.map((doc) => (
              <Card key={doc.id} className="flex flex-col justify-between gap-3 p-4 text-sm">
                <div className="space-y-2">
                  <h3 className="break-all font-semibold text-content">{doc.filename}</h3>
                  <p className="text-xs text-muted">Edition {doc.edition} · Owner {doc.owner}</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={{ verified: "success", expired: "warning", unverified: "neutral" }[doc.review.status]}>
                      {{ verified: "Verified", expired: "Review expired", unverified: "Unverified" }[doc.review.status]}
                    </Badge>
                    {doc.stale && <Badge tone="warning">Stale edition</Badge>}
                    {doc.duplicate_copies && <Badge tone="warning">{doc.duplicate_copies} copies</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
                  <span className="font-mono">
                    Published {doc.published_at.slice(0, 10)}
                    {doc.review.review_by ? ` · Review ${doc.review.review_by.slice(0, 10)}` : ""}
                  </span>
                  {canPreview && (
                    <Button variant="secondary" size="sm" onClick={() => setReviewDocument(doc)}>Review</Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        ) : <Card className="p-8 text-center text-sm text-muted">No documents in your review scope.</Card>}
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" disabled={pages.length < 2}
            onClick={() => paginate(pages.slice(0, -1))}>Previous</Button>
          <Button variant="secondary" size="sm" disabled={!report.next_cursor}
            onClick={() => paginate([...pages, report.next_cursor])}>Next</Button>
        </div>
      </section>

      {canPreview && (
        <section className="space-y-3 border-t border-line pt-6">
          <div>
            <h2 className="text-base font-semibold text-content">Recorded conflicts</h2>
            <p className="mt-0.5 text-xs text-secondary">
              Evidence from the most recent 100 conflict reports in the last {report.conflict_days} days.
            </p>
          </div>
          {report.conflicts.length ? (
            <div className="grid gap-3">
              {report.conflicts.map((conflict) => (
                <Card key={conflict.id} className="space-y-3 p-4 text-sm">
                  <time className="block font-mono text-[11px] text-muted" dateTime={conflict.created_at}>
                    {new Date(conflict.created_at).toLocaleString()}
                  </time>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {conflict.sources.map((source, index) => (
                      <div key={source.id + "-" + index} className="rounded-lg border border-line bg-rail p-3">
                        <button type="button" className="break-all text-left text-xs font-semibold text-content underline underline-offset-4 hover:opacity-80"
                          onClick={() => setPreview(source)}>{source.filename}</button>
                        <p className="mt-0.5 text-[11px] text-muted">Edition {source.edition} · Owner {source.owner}</p>
                        {source.excerpt && <blockquote className="mt-2 border-l-2 border-warning pl-2.5 text-xs leading-relaxed text-secondary">{source.excerpt}</blockquote>}
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          ) : <Card className="p-6 text-sm text-muted">No current conflicts found in your review scope.</Card>}
        </section>
      )}

      <section className="space-y-3 border-t border-line pt-6">
        <h2 className="text-base font-semibold text-content">Unanswered questions</h2>
        <KnowledgeGaps embedded />
      </section>

      {preview && <DocumentPreview documentId={preview.id} filename={preview.filename}
        fileType={preview.file_type} onClose={() => setPreview(null)} />}
      {reviewDocument && (
        <Modal
          title={`Review ${reviewDocument.filename}`}
          onClose={() => {
            setReviewDocument(null);
            paginate([...pages]);
          }}
        >
          <DocumentVersions
            document={reviewDocument}
            options={[]}
            canEdit={false}
          />
        </Modal>
      )}
    </div>
  );
}
