import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Search, SquarePen } from "lucide-react";
import { adminNavigationForUser, hasPermission, isAdminArea, navForUser } from "../../lib/nav";
import { apiFetch, getConversations, getSharedConversations } from "../../lib/apiClient";
import { useAuth } from "../../lib/AuthContext";
import Modal from "./Modal";

export default function CommandPalette({ user }) {
  const navigate = useNavigate();
  const { bootstrap } = useAuth();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [threads, setThreads] = useState([]);
  const [projects, setProjects] = useState([]);
  const [docs, setDocs] = useState([]);
  const results = useRef(null);
  const canSearch = hasPermission(user, "documents:search");
  const canChat = canSearch || hasPermission(user, "data:query");
  const admin = bootstrap?.capabilities.canAccessAdmin ?? navForUser(user).some(({ path }) => path === "/app/admin");

  function close() { setOpen(false); }
  function show() { setQuery(""); setSelected(0); setOpen(true); }

  useEffect(() => {
    const shortcut = (event) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" ||
          (!open && document.querySelector("dialog[open]"))) return;
      event.preventDefault();
      if (open) close(); else show();
    };
    window.addEventListener("keydown", shortcut);
    window.addEventListener("ekip:command-palette", show);
    return () => {
      window.removeEventListener("keydown", shortcut);
      window.removeEventListener("ekip:command-palette", show);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !canChat) return;
    let active = true;
    getConversations().then((response) => {
      if (active) setThreads(response.conversations);
      if (canSearch) return getSharedConversations().then((shared) => {
        if (active) setThreads((current) => [...current, ...shared.conversations]);
      });
    }).catch(() => {});
    apiFetch("/api/projects").then((response) => { if (active) setProjects(response.projects); }).catch(() => {});
    return () => { active = false; };
  }, [open, canChat, canSearch]);

  useEffect(() => {
    if (!open || !query.trim() || !canSearch) return;
    const controller = new AbortController();
    const timer = setTimeout(() => apiFetch("/api/me/knowledge?q=" + encodeURIComponent(query), {
      signal: controller.signal,
    }).then((response) => { if (!controller.signal.aborted) setDocs(response.documents); }).catch(() => {}), 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, canSearch]);

  const actions = useMemo(() => {
    const commands = navForUser(user).filter(({ path, section }) => !isAdminArea(path) && section !== "Admin Console")
      .map(({ label, path }) => ({ id: path, label, section: "Command", path }));
    if (admin) commands.push(...adminNavigationForUser(user).map(({ label, path }) => ({
      id: "admin:" + path, label, path, section: "Admin Panel",
    })));
    if (canChat) commands.unshift({ id: "new", label: "New Session", icon: SquarePen, path: "/app/ask?new=1", section: "Command" });
    const chats = threads.map(({ id, title }) => ({
      id: "chat:" + id, label: title || "New Session", section: "Chat", path: "/app/ask?thread=" + encodeURIComponent(id),
    }));
    const projectsList = projects.map(({ id, name }) => ({
      id: "project:" + id, label: name, section: "New chat in project", path: "/app/ask?new=1&project=" + encodeURIComponent(id),
    }));
    const documents = query.trim() ? docs.map(({ id, filename, version_number }) => ({
      id: "doc:" + id, label: filename, section: "Attach edition " + version_number, path: "/app/ask?scopeDoc=" + encodeURIComponent(id),
    })) : [];
    const q = query.trim().toLowerCase();
    return [...chats, ...projectsList, ...commands, ...documents].filter(({ label, section }) =>
      !q || label.toLowerCase().includes(q) || section.toLowerCase().includes(q)).slice(0, 80);
  }, [user, threads, projects, docs, query, canChat, admin]);

  const active = Math.min(selected, Math.max(actions.length - 1, 0));
  useEffect(() => { results.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active]);

  function run(action) { if (action) { navigate(action.path); close(); } }
  return (
    <>
      <button type="button" onClick={show} aria-label="Search chats and commands" title="Search chats and commands"
        className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-xs text-secondary hover:bg-subtle">
        <Search size={16} /> <kbd className="hidden sm:inline">?K</kbd>
      </button>
      {open && <Modal title="Search chats and knowledge" onClose={close} className="max-w-xl">
        <input autoFocus type="search" className="form-control mb-2 w-full" value={query}
          aria-label="Search chats, projects, documents, and commands" placeholder="Search chats, projects, documents, and commands"
          onChange={(event) => { setQuery(event.target.value); setSelected(0); setDocs([]); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && actions.length) { event.preventDefault(); run(actions[active]); }
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && actions.length) {
              event.preventDefault();
              setSelected(event.key === "Home" ? 0 : event.key === "End" ? actions.length - 1 :
                (active + (event.key === "ArrowUp" ? -1 : 1) + actions.length) % actions.length);
            }
          }} />
        <ul ref={results} className="max-h-[52vh] overflow-auto">
          {actions.map((item, index) => <li key={item.id}>
            <button type="button" aria-current={active === index} onClick={() => run(item)}
              className={"flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm " +
                (active === index ? "bg-subtle" : "hover:bg-subtle")}>
              <span className="truncate">{item.label}</span>
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted">{item.section} <ArrowRight size={14} /></span>
            </button>
          </li>)}
          {!actions.length && <li className="px-2 py-3 text-sm text-muted">No matches</li>}
        </ul>
      </Modal>}
    </>
  );
}
