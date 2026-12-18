import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Search, SquarePen, SunMoon } from "lucide-react";
import { adminTabsForUser, navForUser } from "../../lib/nav";
import { useTheme } from "../../hooks/useTheme";

export default function CommandPalette({ user }) {
  const navigate = useNavigate();
  const { toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const returnFocusRef = useRef(null);

  const actions = useMemo(() => {
    const primary = navForUser(user)
      .filter((item) => item.section !== "Admin Console")
      .map((item) => ({
        id: item.path,
        label: item.label,
        section: item.section,
        run: () => navigate(item.path),
      }));

    const adminTabs = adminTabsForUser(user).map((tab) => ({
      id: `admin:${tab.id}`,
      label: `Admin Console · ${tab.label}`,
      section: "Admin Tab",
      run: () => navigate(`/app/admin?tab=${tab.id}`),
    }));

    const utilities = [
      {
        id: "action:new-thread",
        label: "New Chat",
        section: "Shortcut",
        shortcut: "⌘N",
        icon: SquarePen,
        run: () => navigate("/app/ask?new=1"),
      },
      {
        id: "action:toggle-theme",
        label: "Toggle color theme (Dark / Light)",
        section: "Appearance",
        icon: SunMoon,
        run: () => toggleTheme(),
      },
    ];

    return [...utilities, ...primary, ...adminTabs];
  }, [navigate, toggleTheme, user]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      ({ label, section }) =>
        label.toLowerCase().includes(q) || section.toLowerCase().includes(q)
    );
  }, [actions, query]);

  const activeIndex = filtered.length ? Math.min(selected, filtered.length - 1) : 0;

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
      } else if (event.key === "Enter" && filtered[activeIndex]) {
        event.preventDefault();
        filtered[activeIndex].run();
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
  }, [activeIndex, filtered, open]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          if (!open) returnFocusRef.current = event.currentTarget;
          setQuery("");
          setSelected(0);
          setOpen((current) => !current);
        }}
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-xs text-secondary transition-colors hover:border-control hover:bg-subtle hover:text-content"
      >
        <Search className="size-3.5 text-muted" strokeWidth={1.75} aria-hidden="true" />
        <span className="hidden sm:inline">Command</span>
        <kbd className="rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">
          ⌘K
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-overlay px-4 pt-[12vh]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="command-palette-title"
            className="w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
          >
            <h2 id="command-palette-title" className="sr-only">
              Command palette
            </h2>
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                aria-label="Jump to view, Admin Console tab, or action"
                aria-controls="command-palette-actions"
                className="w-full bg-transparent text-sm text-content outline-none placeholder:text-muted"
                placeholder="Jump to view, Admin Console tab, or action..."
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelected(0);
                }}
              />
              <kbd className="rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">
                ESC
              </kbd>
            </div>
            <ul id="command-palette-actions" className="max-h-[55vh] overflow-y-auto p-2">
              {filtered.map((action, index) => {
                const Icon = action.icon || ArrowRight;
                const isSelected = activeIndex === index;
                return (
                  <li key={action.id}>
                    <button
                      type="button"
                      className={`flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-[13px] transition-colors ${
                        isSelected ? "bg-subtle text-content" : "text-secondary hover:text-content"
                      }`}
                      aria-current={isSelected ? "true" : undefined}
                      onMouseEnter={() => setSelected(index)}
                      onClick={() => {
                        action.run();
                        setOpen(false);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                        <span className="truncate font-medium">{action.label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {action.shortcut && (
                          <kbd className="rounded border border-line bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            {action.shortcut}
                          </kbd>
                        )}
                        <span className="text-[11px] text-muted">{action.section}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {!filtered.length && (
                <li className="px-3 py-6 text-center text-sm text-muted">
                  No matching views or actions.
                </li>
              )}
            </ul>
            <div className="flex items-center justify-between border-t border-line bg-rail px-4 py-2 text-[11px] text-muted">
              <span>Navigate with ↑↓ · Open with Enter</span>
              <span className="font-mono">⌘K</span>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
