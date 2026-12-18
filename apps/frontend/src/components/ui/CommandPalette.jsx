import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { navForUser } from "../../lib/nav";
import Button from "./Button";

export default function CommandPalette({ user }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const returnFocusRef = useRef(null);
  const actions = useMemo(() => navForUser(user).map((item) => ({
    label: `Open ${item.label}`,
    path: item.path,
    section: item.section,
  })), [user]);
  const filtered = actions.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    if (open) inputRef.current?.focus();
    else returnFocusRef.current?.focus?.();
  }, [open]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!open) returnFocusRef.current = document.activeElement;
        setQuery("");
        setSelected(0);
        setOpen((current) => !current);
        return;
      }
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      } else if (event.key === "ArrowDown" && filtered.length) {
        event.preventDefault();
        setSelected((index) => (index + 1) % filtered.length);
      } else if (event.key === "ArrowUp" && filtered.length) {
        event.preventDefault();
        setSelected((index) => (index - 1 + filtered.length) % filtered.length);
      } else if (event.key === "Enter" && filtered[selected]) {
        event.preventDefault();
        navigate(filtered[selected].path);
        setOpen(false);
      } else if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll("input, button:not(:disabled)") || [];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [filtered, navigate, open, selected]);

  useEffect(() => setSelected(0), [query]);

  return (
    <>
      <Button type="button" variant="ghost" className="min-h-9 px-3" aria-haspopup="dialog"
        aria-expanded={open} onClick={(event) => {
          if (!open) returnFocusRef.current = event.currentTarget;
          setQuery("");
          setSelected(0);
          setOpen((current) => !current);
        }}>
        Commands <kbd className="rounded border border-line px-1.5 py-0.5 text-[10px]">⌘ K / Ctrl K</kbd>
      </Button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh]"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="command-palette-title"
            className="w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-xl">
            <h2 id="command-palette-title" className="sr-only">Command palette</h2>
            <input ref={inputRef} type="search" aria-label="Find an action"
              aria-controls="command-palette-actions"
              className="form-control w-full rounded-none border-0 border-b border-line px-4 py-4"
              placeholder="Search pages and actions" value={query} onChange={(event) => setQuery(event.target.value)} />
            <ul id="command-palette-actions" className="max-h-[55vh] overflow-y-auto p-2">
              {filtered.map((action, index) => (
                <li key={action.path}>
                  <button type="button" className={`flex min-h-11 w-full items-center justify-between rounded-md px-3 text-left text-sm ${selected === index ? "bg-subtle text-content" : "text-muted"}`}
                    aria-current={selected === index ? "true" : undefined}
                    onMouseEnter={() => setSelected(index)} onClick={() => { navigate(action.path); setOpen(false); }}>
                    <span>{action.label}</span>
                    <span className="text-xs text-muted">{action.section}</span>
                  </button>
                </li>
              ))}
              {!filtered.length && <li className="px-3 py-5 text-sm text-muted">No available actions match.</li>}
            </ul>
            <p className="border-t border-line px-4 py-2 text-xs text-muted">Use arrow keys to move, Enter to open, Esc to close.</p>
          </section>
        </div>
      )}
    </>
  );
}
