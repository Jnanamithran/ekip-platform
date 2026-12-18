import { useEffect, useState } from "react";
import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";

const COPY = {
  rename: { title: "Rename thread", action: "Save", label: "Thread title" },
  share: { title: "Share thread", action: "Share", label: "Workspace member email" },
  delete: { title: "Delete thread?", action: "Delete thread" },
};

export default function ChatActionDialog({ action, busy, error, onClose, onSubmit }) {
  const [value, setValue] = useState(action?.type === "rename" ? action.conversation.title : "");
  const type = action?.type;
  const copy = type ? COPY[type] : null;

  useEffect(() => {
    if (!action) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [action, onClose]);

  if (!action || !copy) return null;

  return (
    <ModalBackdrop
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-action-title"
        className="w-[min(28rem,calc(100%-2rem))] overflow-hidden rounded-xl border border-line bg-surface text-content shadow-2xl"
      >
        <form
          className="flex flex-col gap-4 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(value);
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="chat-action-title" className="font-display text-base font-semibold text-content">
                {copy.title}
              </h2>
              {type === "delete" && (
                <p className="mt-1.5 text-sm text-secondary">
                  &ldquo;{action.conversation.title}&rdquo; and its saved messages will be permanently deleted.
                </p>
              )}
              {type === "share" && (
                <p className="mt-1.5 text-sm text-secondary">
                  Viewers can only see answers whose cited sources they are permitted to access.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-content"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>

          {copy.label && (
            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              {copy.label}
              <input
                autoFocus
                required
                type={type === "share" ? "email" : "text"}
                maxLength={type === "rename" ? 80 : undefined}
                className="form-control"
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          )}

          {error && <StatusBanner tone="error" message={error} />}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={type === "delete" ? "danger" : "primary"} disabled={busy}>
              {busy ? "Working…" : copy.action}
            </Button>
          </div>
        </form>
      </section>
    </ModalBackdrop>
  );
}
