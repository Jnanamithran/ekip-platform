import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Card from "../components/ui/Card";
import Button from "../components/ui/Button";
import StatusBanner from "../components/ui/StatusBanner";
import { apiFetch } from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";

const INDEX_STATUS = {
  drift: "Index permissions differ from the database",
  no_detected_drift: "No permission mismatch found in current text chunks",
  not_indexed: "Document is not indexed",
  unavailable: "Text index unavailable",
};

export default function DocumentAccessAudit() {
  const { user } = useAuth();
  const [cursors, setCursors] = useState([""]);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const canSimulate = hasPermission(user, "documents:search") &&
    (hasPermission(user, "permissions:simulate_users") || hasPermission(user, "permissions:simulate_roles"));

  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/admin/audit/document-access?after=" + encodeURIComponent(cursors.at(-1)), { signal: controller.signal })
      .then(setReport)
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [cursors]);

  function paginate(next) {
    setReport(null);
    setError("");
    setCursors(next);
  }

  if (error) return <StatusBanner tone="error" message={error} />;
  if (!report) return <p role="status" className="text-sm text-secondary">Loading document access</p>;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-rail px-4 py-3 text-xs leading-relaxed text-secondary">
        Broad access means three or more granted roles have active readers in the document department.
        Owners also have implicit workspace access.
      </div>

      {report.documents.length ? (
        <div className="grid gap-3">
          {report.documents.map((document) => (
            <Card key={document.id} className="space-y-3 p-5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-all font-semibold text-content">{document.filename}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {document.department} · {document.inherited ? "Inherited folder grants" : "Explicit document grants"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {document.broadly_visible && (
                    <span className="rounded-md border border-warning/25 bg-warning-subtle px-2 py-0.5 text-[11px] font-medium text-warning">
                      Broad access
                    </span>
                  )}
                  <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    document.index === "drift"
                      ? "border-danger/25 bg-danger-subtle text-danger"
                      : "border-line bg-subtle text-secondary"
                  }`}>
                    {document.index === "drift" ? "Index drift" : document.index === "no_detected_drift" ? "Synced" : document.index === "not_indexed" ? "Not indexed" : "Unavailable"}
                  </span>
                </div>
              </div>

              <p className={`text-xs ${document.index === "drift" ? "font-medium text-danger" : "text-secondary"}`}>
                {INDEX_STATUS[document.index]}
              </p>

              {document.grants.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {document.grants.map((grant) => (
                    <span
                      key={grant.id}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                        grant.stale
                          ? "border-warning/25 bg-warning-subtle text-warning"
                          : "border-line bg-rail text-content"
                      }`}
                    >
                      <span className="font-medium">{grant.role}</span>
                      <span className="text-[11px] text-muted">
                        {grant.stale ? "stale" : `${grant.active_readers} readers`}
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">No explicit role grants configured.</p>
              )}

              {canSimulate && (
                <div className="border-t border-line pt-3">
                  <Link
                    className="inline-flex items-center text-xs font-medium text-content underline underline-offset-4 hover:opacity-80"
                    to={"/app/permission-simulator?query=" + encodeURIComponent(document.filename)}
                  >
                    Inspect in Permission Simulator →
                  </Link>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-8 text-center text-sm text-muted">No documents in your audit scope.</Card>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button variant="secondary" size="sm" disabled={cursors.length === 1} onClick={() => paginate(cursors.slice(0, -1))}>Previous</Button>
        <Button variant="secondary" size="sm" disabled={!report.next_cursor} onClick={() => paginate([...cursors, report.next_cursor])}>Next</Button>
      </div>
    </div>
  );
}
