import { useEffect, useRef, useState } from "react";
import Button from "../ui/Button";

const COPY = {
  rename: { title: "Rename chat", action: "Save", label: "Chat name" },
  share: { title: "Share chat", action: "Share", label: "Workspace member email" },
  delete: { title: "Delete chat?", action: "Delete chat" },
};

export default function ChatActionDialog({ action, busy, error, onClose, onSubmit }) {
  const dialogRef = useRef(null);
  const [value, setValue] = useState(action?.type === "rename" ? action.conversation.title : "");
  const type = action?.type;
  const copy = type ? COPY[type] : null;

  useEffect(() => {
    if (!action) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [action, type]);

  if (!action || !copy) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="chat-action-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="w-[min(28rem,calc(100%-2rem))] rounded-xl border border-line bg-surface p-0 text-content shadow-xl backdrop:bg-overlay"
    >
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => { event.preventDefault(); onSubmit(value); }}
      >
        <div>
          <h2 id="chat-action-title" className="text-lg font-semibold">{copy.title}</h2>
          {type === "delete" && <p className="mt-2 text-sm text-muted">“{action.conversation.title}” and its saved messages will be deleted.</p>}
          {type === "share" && <p className="mt-2 text-sm text-muted">Viewers can only see answers whose sources they can access.</p>}
        </div>
        {copy.label && (
          <label className="flex flex-col gap-1 text-sm font-medium">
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
        {error && <p role="alert" className="notice notice-error">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={type === "delete" ? "danger" : "primary"} disabled={busy}>
            {busy ? "Working…" : copy.action}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
