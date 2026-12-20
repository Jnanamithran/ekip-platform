import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiFetch } from "../../lib/apiClient";
import ModalBackdrop from "../motion/ModalBackdrop";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";

const path = "/ai/access-requests";

export default function AccessRequestInbox({ onClose }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(path + "/inbox", { signal: controller.signal })
      .then(({ requests }) => { if (!controller.signal.aborted) setItems(requests); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const escape = (event) => { if (event.key === "Escape" && !pending) onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose, pending]);

  async function decide(id, action) {
    setPending(true);
    setError("");
    try {
      const { state } = await apiFetch(path + "/" + encodeURIComponent(id), {
        method: "PATCH", body: JSON.stringify({ action }),
      });
      setItems((current) => current.map((item) => item.id === id ? { ...item, state } : item));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <ModalBackdrop onMouseDown={(event) => { if (event.target === event.currentTarget && !pending) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="access-request-title"
        className="max-h-[84dvh] w-full max-w-xl space-y-4 overflow-auto rounded-lg border border-line bg-surface p-5">
        <header className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-content" id="access-request-title">Document access requests</h2>
          <Button variant="ghost" size="icon" aria-label="Close access requests" disabled={pending} onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </header>
        {error && <StatusBanner tone="error" message={error} />}
        {!items && !error && <p className="text-sm text-muted" role="status">Loading requests</p>}
        {items?.length === 0 && <p className="text-sm text-secondary">No requests to review.</p>}
        {items?.map((item) => (
          <article key={item.id} className="space-y-2 rounded-md border border-line p-3 text-sm">
            <div className="flex flex-wrap items-start gap-2">
              <p className="min-w-0 flex-1 break-words font-medium text-content">{item.question}</p>
              <Badge tone={item.state === "Approved" ? "success" : "neutral"}>{item.state}</Badge>
            </div>
            <p className="break-words text-xs text-secondary">{item.document?.filename || "No eligible document matched"}</p>
            <div className="flex flex-wrap gap-2">
              {item.state === "Pending" && (
                <>
                  {item.document && <Button size="sm" disabled={pending} onClick={() => decide(item.id, "approve")}>Approve</Button>}
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => decide(item.id, "deny")}>Deny</Button>
                </>
              )}
              {item.state === "Approved" && item.document && (
                <Button variant="secondary" size="sm" disabled={pending} onClick={() => decide(item.id, "revoke")}>
                  Revoke access
                </Button>
              )}
            </div>
          </article>
        ))}
      </section>
    </ModalBackdrop>
  );
}
