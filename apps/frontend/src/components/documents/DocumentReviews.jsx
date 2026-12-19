import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiFetch, downloadDocumentDraft } from "../../lib/apiClient";
import ModalBackdrop from "../motion/ModalBackdrop";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";

const path = "/ai/document-drafts";

export default function DocumentReviews({ onClose, onApproved }) {
  const [report, setReport] = useState(null);
  const [after, setAfter] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(path + "?after=" + encodeURIComponent(after), { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReport(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [after]);

  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape" && !pending) onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose, pending]);

  async function perform(operation) {
    setPending(true);
    setError("");
    try {
      await operation();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function transition(draft, action) {
    if (action === "delete" && !window.confirm("Delete this unpublished draft?")) return;
    perform(async () => {
      const endpoint = path + "/" + encodeURIComponent(draft.id);
      if (action === "delete") await apiFetch(endpoint, { method: "DELETE" });
      else await apiFetch(endpoint + "/" + action, { method: "POST" });
      if (action === "approve") await onApproved();
      setReport(await apiFetch(path + "?after=" + encodeURIComponent(after)));
    });
  }

  function download(draft) {
    perform(async () => {
      const blob = await downloadDocumentDraft(draft.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = draft.filename;
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return (
    <ModalBackdrop onMouseDown={(event) => { if (event.currentTarget === event.target && !pending) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="document-review-title"
        className="max-h-[86dvh] w-full max-w-2xl space-y-4 overflow-auto rounded-lg border border-line bg-surface p-5 text-sm">
        <header className="flex items-center justify-between gap-3">
          <h2 id="document-review-title" className="text-lg font-semibold text-content">Document reviews</h2>
          <Button variant="ghost" size="icon" aria-label="Close document reviews" disabled={pending} onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </header>
        {error && <StatusBanner tone="error" message={error} />}
        {!report && !error && <p className="text-secondary" role="status">Loading reviews</p>}
        {report?.drafts.length === 0 && <p className="text-secondary">No drafts or reviews on this page.</p>}
        {report?.drafts.map((draft) => (
          <article key={draft.id} className="space-y-2 rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="break-all font-medium text-content">{draft.filename}</h3>
              <Badge tone={draft.state === "Approved" ? "success" : "neutral"}>{draft.state}</Badge>
              {draft.base_document_id && <span className="text-xs text-secondary">Revised edition</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.state !== "Approved" && (
                <Button size="sm" variant="secondary" disabled={pending} onClick={() => download(draft)}>
                  Download review copy
                </Button>
              )}
              {draft.owned && draft.state === "Draft" && (
                <>
                  <Button size="sm" disabled={pending} onClick={() => transition(draft, "submit")}>Submit for review</Button>
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => transition(draft, "delete")}>Delete draft</Button>
                </>
              )}
              {draft.can_decide && (
                <>
                  <Button size="sm" disabled={pending} onClick={() => transition(draft, "approve")}>Approve and index</Button>
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => transition(draft, "return")}>Return to draft</Button>
                </>
              )}
            </div>
          </article>
        ))}
        {(after || report?.next_cursor) && (
          <div className="flex gap-2">
            {!!after && <Button variant="secondary" size="sm" disabled={pending} onClick={() => setAfter("")}>First page</Button>}
            {report?.next_cursor && <Button variant="secondary" size="sm" disabled={pending}
              onClick={() => setAfter(report.next_cursor)}>Next page</Button>}
          </div>
        )}
      </section>
    </ModalBackdrop>
  );
}
