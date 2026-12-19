import { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { apiFetch } from "../../lib/apiClient";
import ModalBackdrop from "../motion/ModalBackdrop";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";
import DocumentPreview from "./DocumentPreview";

const endpoint = "/ai/subscriptions";

export default function KnowledgeNotifications() {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [topic, setTopic] = useState("");
  const [preview, setPreview] = useState(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let controller;
    function refresh() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      apiFetch(endpoint, { signal: request.signal })
        .then((data) => {
          if (!request.signal.aborted) {
            setReport(data);
            setError("");
          }
        })
        .catch((failure) => {
          if (!request.signal.aborted) {
            setReport(null);
            setError(failure.message);
          }
        });
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("knowledge-subscriptions-updated", refresh);
    return () => {
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener("knowledge-subscriptions-updated", refresh);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  async function change(path, options, after) {
    setPending(true);
    setError("");
    try {
      await apiFetch(path, options);
      after?.();
      window.dispatchEvent(new Event("knowledge-subscriptions-updated"));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function followTopic(event) {
    event.preventDefault();
    if (!topic.trim()) return;
    change(endpoint, { method: "POST", body: JSON.stringify({ kind: "topic", target: topic }) }, () => setTopic(""));
  }

  return (
    <>
      <Button size="icon" variant="secondary" className="relative" aria-label="Knowledge notifications"
        onClick={() => { setOpen(true); setReport(null); }}>
        <Bell className="size-4" aria-hidden="true" />
        {!!report?.changes.length && <span className="absolute right-1 top-1 size-2 rounded-full bg-accent" />}
      </Button>
      {open && (
        <ModalBackdrop onMouseDown={(event) => { if (event.currentTarget === event.target) setOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-label="Knowledge subscriptions"
            className="max-h-[85dvh] w-full max-w-xl space-y-4 overflow-auto rounded-lg border border-line bg-surface p-5 text-sm text-content">
            <header className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Knowledge subscriptions</h2>
              <Button size="icon" variant="ghost" onClick={() => setOpen(false)} aria-label="Close notifications">
                <X className="size-4" aria-hidden="true" />
              </Button>
            </header>
            {error && <StatusBanner tone="error" message={error} />}
            <form onSubmit={followTopic} className="flex gap-2">
              <input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={100}
                aria-label="Topic in document names" placeholder="Topic in document names"
                className="min-w-0 flex-1 rounded-md border border-line bg-background px-3" />
              <Button type="submit" disabled={pending || !topic.trim()}>Follow topic</Button>
            </form>
            {report ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">Unread changes</h3>
                  <Button size="sm" variant="secondary" disabled={pending || !report.changes.length}
                    onClick={() => change(endpoint + "/read", { method: "POST", body: JSON.stringify({ through: report.as_of }) })}>
                    Mark all read
                  </Button>
                </div>
                {report.changes.length ? (
                  <ul className="divide-y divide-line">
                    {report.changes.map(({ id, number, published_at, document }) => (
                      <li key={id} className="py-2">
                        <button type="button" className="text-left break-all text-accent underline"
                          onClick={() => { setOpen(false); setPreview(document); }}>
                          {document.filename}
                        </button>
                        <p className="text-xs text-muted">Edition {number} | {new Date(published_at).toLocaleString()}</p>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-muted">No unread changes.</p>}
                <h3 className="font-semibold">Following</h3>
                {report.subscriptions.length ? (
                  <ul className="divide-y divide-line">
                    {report.subscriptions.map(({ id, label }) => (
                      <li key={id} className="flex items-center justify-between gap-2 py-2">
                        <span className="break-all">{label}</span>
                        <Button size="sm" variant="ghost" disabled={pending}
                          onClick={() => change(endpoint + "/" + encodeURIComponent(id), { method: "DELETE" })}>
                          Unfollow
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-muted">Follow a topic here or follow a document from its preview.</p>}
              </>
            ) : !error && <p role="status" className="text-muted">Loading subscriptions</p>}
          </section>
        </ModalBackdrop>
      )}
      {preview && <DocumentPreview documentId={preview.id} filename={preview.filename} fileType={preview.file_type}
        onClose={() => setPreview(null)} />}
    </>
  );
}
