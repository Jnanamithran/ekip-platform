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
    <div className="space-y-3">
      <p className="text-sm text-secondary">
        Broad access means three or more granted roles have active readers in the document department.
        Owners also have implicit workspace access.
      </p>
      {report.documents.length ? report.documents.map((document) => (
        <Card key={document.id} className="space-y-2 p-4 text-sm">
          <h2 className="break-all font-medium text-content">{document.filename}</h2>
          <p className="text-secondary">
            {document.department} | {document.inherited ? "Folder grants" : "Document grants"}
            {document.broadly_visible && " | Broad access"}
          </p>
          <p className={document.index === "drift" ? "font-medium text-content" : "text-secondary"}>
            {INDEX_STATUS[document.index]}
          </p>
          {document.grants.length ? (
            <ul className="list-disc space-y-1 pl-5 text-secondary">
              {document.grants.map((grant) => (
                <li key={grant.id}>
                  {grant.role} ({grant.stale ? "stale grant, no active readers" : grant.active_readers + " active readers"})
                </li>
              ))}
            </ul>
          ) : <p className="text-secondary">No explicit role grants</p>}
          {canSimulate && (
            <Link className="inline-block text-accent underline" to={"/app/permission-simulator?query=" + encodeURIComponent(document.filename)}>
              Check in Permission Simulator
            </Link>
          )}
        </Card>
      )) : <p className="text-sm text-secondary">No documents in your audit scope.</p>}
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={cursors.length === 1} onClick={() => paginate(cursors.slice(0, -1))}>Previous</Button>
        <Button variant="secondary" size="sm" disabled={!report.next_cursor} onClick={() => paginate([...cursors, report.next_cursor])}>Next</Button>
      </div>
    </div>
  );
}
