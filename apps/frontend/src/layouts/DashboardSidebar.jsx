import { useEffect, useRef, useState } from "react";
import {
  Activity, ArrowLeft, BookOpen, Bot, BriefcaseBusiness, Building2, ClipboardCheck, CloudUpload, Cpu, Database,
  Ellipsis, FileText, Folder, HeartPulse, History, KeyRound, Loader2, Lock, LogOut, Menu, MessageSquare,
  PanelLeftClose, Pin, Plug, Plus, ScrollText, Search, SearchX, Settings, ShieldCheck, SlidersHorizontal,
  Sparkles, SquarePen, Star, UserRound, Users, Wrench,
} from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { adminNavigationGroupsForUser, hasPermission, isAdminArea, navForUser } from "../lib/nav";
import { useAuth } from "../lib/AuthContext";
import { apiFetch, deleteConversation, getAnswerHistory, getConversations, renameConversation, shareConversation } from "../lib/apiClient";
import Avatar from "../components/ui/Avatar";
import { PopoverMenu } from "../components/ui/Dropdown";
import Modal from "../components/ui/Modal";
import Button from "../components/ui/Button";
import Select from "../components/ui/Select";
import ProjectEditor from "../components/chat/ProjectEditor";
import ChatActionDialog from "../components/chat/ChatActionDialog";
import ModalBackdrop from "../components/motion/ModalBackdrop";

const projectIcons = { folder: Folder, book: BookOpen, briefcase: BriefcaseBusiness, star: Star };
const adminIcons = {
  "existing-connectors": Plug,
  "add-connector": CloudUpload,
  "data-sources": Database,
  integrations: Plug,
  agents: Bot,
  "document-sets": Folder,
  "slack-bots": MessageSquare,
  actions: Wrench,
  models: Cpu,
  "search-settings": SlidersHorizontal,
  "document-processing": FileText,
  settings: Settings,
  users: Users,
  departments: Building2,
  roles: KeyRound,
  "api-keys": KeyRound,
  "token-rate-limits": ShieldCheck,
  analytics: Activity,
  "query-history": History,
  "knowledge-gaps": SearchX,
  "knowledge-health": HeartPulse,
  audit: ScrollText,
  "document-access": Lock,
  "evaluation-candidates": ClipboardCheck,
  documents: Folder,
  simulator: ShieldCheck,
};
const actionClass = "flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-subtle";

function threadGroup(thread) {
  if (thread.pinned) return "Pinned";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const time = new Date(thread.updated_at || thread.created_at);
  if (time >= today) return "Today";
  today.setDate(today.getDate() - 7);
  return time >= today ? "Previous 7 Days" : "Older";
}

export default function DashboardSidebar({ user, onSignOut, mobileOpen, onCloseMobile }) {
  const { bootstrap, updatePreferences } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const collapsed = Boolean(bootstrap?.preferences.sidebarCollapsed) && !mobileOpen;
  const canAdmin = bootstrap?.capabilities.canAccessAdmin ?? navForUser(user).some(({ path }) => path === "/app/admin");
  const canChat = hasPermission(user, "documents:search") || hasPermission(user, "data:query");
  const canAssistants = hasPermission(user, "documents:search");
  const canDocuments = !canAdmin && navForUser(user).some(({ path }) => path === "/app/upload");
  const admin = canAdmin && isAdminArea(location.pathname);
  const [threads, setThreads] = useState([]);
  const [projects, setProjects] = useState([]);
  const [activeThread, setActiveThread] = useState("");
  const [generatingIds, setGeneratingIds] = useState([]);
  const [closed, setClosed] = useState([]);
  const [menu, setMenu] = useState(null);
  const [edit, setEdit] = useState(null);
  const [remove, setRemove] = useState(null);
  const [move, setMove] = useState(null);
  const [target, setTarget] = useState("");
  const [action, setAction] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dragId = useRef("");

  const loadProjects = () => apiFetch("/api/projects").then(({ projects: rows }) => setProjects(rows));
  const loadThreads = () => getConversations().then(({ conversations }) => setThreads(conversations));
  useEffect(() => {
    if (!canChat) return;
    loadProjects().catch(() => {});
    loadThreads().catch(() => {});
  }, [canChat, user.workspace_id]);
  useEffect(() => {
    const sync = (event) => {
      setThreads(event.detail?.conversations || []);
      setActiveThread(event.detail?.conversationId || "");
      setGeneratingIds(event.detail?.generatingIds || []);
    };
    const activate = (event) => {
      const { action: kind, id } = event.detail || {};
      if (kind === "open") navigate("/app/ask?thread=" + encodeURIComponent(id));
      if (kind === "view-all") window.dispatchEvent(new Event("ekip:command-palette"));
    };
    const key = (event) => {
      if (!event.defaultPrevented && !document.querySelector("dialog[open]") &&
          (event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyO" && canChat) {
        event.preventDefault();
        navigate("/app/ask?new=1");
      }
    };
    window.addEventListener("ekip:threads", sync);
    window.addEventListener("ekip:thread-action", activate);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("ekip:threads", sync);
      window.removeEventListener("ekip:thread-action", activate);
      window.removeEventListener("keydown", key);
    };
  }, [navigate, canChat]);

  function go(path) { navigate(path); onCloseMobile?.(); }
  function create(project) {
    const params = new URLSearchParams({ new: "1", request: crypto.randomUUID() });
    if (project) params.set("project", project.id);
    go("/app/ask?" + params);
  }
  function refreshChats() {
    loadThreads().catch(() => {});
    window.dispatchEvent(new Event("ekip:threads-refresh"));
  }
  async function place(thread, data) {
    setError("");
    try {
      await apiFetch("/api/projects/conversations/" + encodeURIComponent(thread.id), {
        method: "PATCH", body: JSON.stringify(data),
      });
      refreshChats();
      setMove(null);
    } catch (failure) { setError(failure.message); }
  }
  function drop(event, project) {
    event.preventDefault();
    const thread = threads.find((entry) => entry.id === dragId.current && !entry.shared);
    dragId.current = "";
    if (thread) place(thread, { project_id: project?.id || null });
  }
  async function exportChat(thread) {
    try {
      const { entries } = await getAnswerHistory(thread.id);
      const url = URL.createObjectURL(new Blob([JSON.stringify({ title: thread.title, entries }, null, 2)],
        { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "ekip-chat.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { setError(failure.message); }
  }
  async function chatAction(value) {
    setBusy(true);
    setError("");
    try {
      if (action.type === "rename") await renameConversation(action.conversation.id, value);
      else if (action.type === "share") await shareConversation(action.conversation.id, value);
      else await deleteConversation(action.conversation.id);
      setAction(null);
      refreshChats();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const workspace = user.workspace_name || user.organization_name || "Workspace";

  function entry(label, Icon, run, tourId) {
    return <button type="button" title={label} aria-label={label} data-tour={tourId} onClick={run} className={actionClass}>
      <Icon size={17} className="shrink-0" aria-hidden="true" />
      {!collapsed && <span className="truncate">{label}</span>}
    </button>;
  }
  function renderThread(thread) {
    return (
      <div key={thread.id} className={"flex min-w-0 items-center rounded-lg " + (thread.id === activeThread ? "bg-subtle" : "hover:bg-subtle")}
        draggable={!thread.shared} onDragStart={(event) => {
          dragId.current = thread.id;
          event.dataTransfer.setData("text/plain", thread.id);
          event.dataTransfer.effectAllowed = "move";
        }} onDragEnd={() => { dragId.current = ""; }}>
        <button type="button" title={thread.title} onClick={() => go("/app/ask?thread=" + encodeURIComponent(thread.id))}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-sm">
          {generatingIds.includes(thread.id) && (
            <Loader2 size={13} className="shrink-0 animate-spin text-accent" aria-label="Generating answer" />
          )}
          {thread.pinned && <Pin size={13} className="shrink-0" />}
          <span className="truncate">{thread.title || "New Session"}</span>
        </button>
        {!thread.shared && <button type="button" className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg"
          aria-label={"Actions for " + thread.title} onClick={(event) => setMenu({ anchor: event.currentTarget, thread })}>
          <Ellipsis size={17} aria-hidden="true" />
        </button>}
      </div>
    );
  }
  const recents = threads
    .filter(({ project_id, assistant_id }) => !assistant_id && !projects.some(({ id }) => id === project_id))
    .sort((a, b) => {
      const aGen = generatingIds.includes(a.id) ? 1 : 0;
      const bGen = generatingIds.includes(b.id) ? 1 : 0;
      if (aGen !== bGen) return bGen - aGen;
      return new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0);
    });
  const menuItems = menu?.thread ? [
    { label: menu.thread.pinned ? "Unpin" : "Pin", run: () => place(menu.thread, { pinned: !menu.thread.pinned }) },
    { label: "Rename", run: () => setAction({ type: "rename", conversation: menu.thread }) },
    { label: "Share", run: () => setAction({ type: "share", conversation: menu.thread }) },
    { label: "Move to project", run: () => { setTarget(menu.thread.project_id || ""); setMove(menu.thread); } },
    { label: "Export", run: () => exportChat(menu.thread) },
    { label: "Delete", run: () => setAction({ type: "delete", conversation: menu.thread }) },
  ] : menu?.project ? [
    { label: "Edit project", run: () => setEdit(menu.project) },
    { label: "Delete project", run: () => setRemove(menu.project) },
  ] : [
    ...(canAdmin ? [{ label: "Admin Panel", icon: Settings, run: () => go("/app/admin") }] : []),
    { label: "Account & Preferences", icon: UserRound, run: () => go("/app/account") },
    { label: "Sign out", icon: LogOut, run: onSignOut },
  ];

  const sidebar = (
    <aside className={"flex h-full shrink-0 flex-col border-r border-line bg-rail " + (collapsed ? "w-14" : "w-[260px]")}>
      <div className="flex min-h-13 items-center gap-2 px-2">
        {!collapsed && <>
          <img src="/logo-icon.png" alt="EKIP" className="size-7 rounded object-contain dark:invert" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={workspace}>{workspace}</span>
        </>}
        <button type="button" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-subtle"
          title={mobileOpen ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={mobileOpen ? "Close navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => mobileOpen ? onCloseMobile?.() :
            updatePreferences({ sidebarCollapsed: !collapsed }).catch((failure) => setError(failure.message))}>
          {collapsed ? <Menu size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      <nav aria-label={admin ? "Admin Panel navigation" : "Chat navigation"} className="min-h-0 flex-1 overflow-y-auto px-2">
        {admin ? <>
          {entry("Exit Admin", ArrowLeft, () => go("/app/ask"))}
          {adminNavigationGroupsForUser(user).map((group, groupIndex) => (
            <section key={group.title} className={groupIndex === 0 ? "mt-2" : collapsed ? "mt-2 border-t border-line pt-2" : "mt-4"}>
              {!collapsed && (
                <h2 className="px-2 pb-1 text-xs font-semibold text-content">{group.title}</h2>
              )}
              <div className="space-y-0.5">
                {group.items.map(({ path, label, icon, id }) => {
                  const Icon = adminIcons[icon || id] || Settings;
                  const active = (path.includes("?") || location.pathname === "/app/source-connectors"
                    ? location.pathname + location.search
                    : location.pathname) === path;
                  return <NavLink key={path} to={path} title={label} aria-label={label} onClick={onCloseMobile}
                    className={actionClass + (active ? " relative bg-subtle font-semibold text-content before:absolute before:inset-y-1.5 before:left-0 before:w-[2.5px] before:rounded-full before:bg-accent" : " text-secondary hover:text-content")}>
                    <Icon size={16} className={"shrink-0 " + (active ? "text-accent" : "")} aria-hidden="true" />{!collapsed && <span className="truncate">{label}</span>}
                  </NavLink>;
                })}
              </div>
            </section>
          ))}
        </> : <>
          {canDocuments && entry("Documents", Folder, () => go("/app/upload"), "documents")}
          {canChat && <>
          {entry("New Session", SquarePen, () => create(), "new-session")}
          {entry("Search Chats", Search, () => window.dispatchEvent(new Event("ekip:command-palette")), "search-chats")}
          {canAssistants && entry("Team Assistants", Sparkles, () => go("/app/assistants"), "assistants")}
          {collapsed ? entry("New Project", Folder, () => setEdit({})) : <>
            <div className="mt-4 flex items-center justify-between px-2 text-xs font-medium text-secondary">
              <h2>Projects</h2>
              <button type="button" className="inline-flex size-8 items-center justify-center rounded hover:bg-subtle"
                title="New Project" aria-label="New Project" onClick={() => setEdit({})}><Plus size={16} /></button>
            </div>
            {projects.map((project) => {
              const Icon = projectIcons[project.icon] || Folder;
              const expanded = !closed.includes(project.id);
              return <section key={project.id} className="mb-1" onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => drop(event, project)}>
                <div className="flex items-center gap-1 hover:bg-subtle">
                  <button type="button" aria-expanded={expanded} title={project.description || project.name}
                    className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2 text-left text-sm"
                    onClick={() => setClosed((items) => expanded ? [...items, project.id] : items.filter((id) => id !== project.id))}>
                    <Icon size={15} className="shrink-0" /><span className="truncate">{project.name}</span>
                  </button>
                  <button type="button" className="inline-flex size-8 items-center justify-center rounded"
                    title={"New chat in " + project.name} aria-label={"New chat in " + project.name} onClick={() => create(project)}><Plus size={15} /></button>
                  {project.own && <button type="button" className="inline-flex size-8 items-center justify-center rounded"
                    aria-label={"Manage " + project.name} onClick={(event) => setMenu({ anchor: event.currentTarget, project })}><Ellipsis size={15} /></button>}
                </div>
                {expanded && <div className="ml-3 border-l border-line pl-1">
                  {threads.filter(({ project_id }) => project_id === project.id).map(renderThread)}
                </div>}
              </section>;
            })}
            <section className="mt-4" onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(event)}>
              <h2 className="px-2 text-xs font-medium text-secondary">Recents</h2>
              {["Pinned", "Today", "Previous 7 Days", "Older"].map((group) => {
                const rows = recents.filter((thread) => threadGroup(thread) === group);
                return rows.length ? <div key={group} className="mt-2">
                  <h3 className="px-2 py-1 text-xs text-muted">{group}</h3>{rows.map(renderThread)}
                </div> : null;
              })}
            </section>
          </>}
          </>}
        </>}
      </nav>
      <footer className="shrink-0 space-y-1 border-t border-line p-2">
        {error && !collapsed && <p role="alert" className="break-words text-xs text-danger">{error}</p>}
        <button type="button" title={user.role || "Account"} aria-label="Account & Preferences"
          data-tour="account-menu"
          aria-haspopup="menu" aria-expanded={Boolean(menu && !menu.thread && !menu.project)}
          onClick={(event) => setMenu({ anchor: event.currentTarget })}
          className="flex min-h-9 w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-subtle">
          <Avatar name={user.email} size="sm" />
          {!collapsed && <span className="min-w-0 truncate text-sm">{user.email}</span>}
        </button>
      </footer>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full shrink-0 md:block">{sidebar}</div>
      {mobileOpen && <ModalBackdrop drawer="left" label="Navigation" onClose={onCloseMobile}>{sidebar}</ModalBackdrop>}
      {menu && <PopoverMenu anchor={menu.anchor} label={menu.thread?.title || menu.project?.name || workspace}
        items={menuItems} onClose={() => setMenu(null)} />}
      {edit && <ProjectEditor project={edit} onClose={() => setEdit(null)} onSave={() => {
        setEdit(null); loadProjects().catch((failure) => setError(failure.message));
      }} />}
      {remove && <Modal title="Delete project?" busy={busy} onClose={() => setRemove(null)}>
        <p className="mb-3 text-sm">Chats in {remove.name} will move to Recents.</p>
        <Button variant="danger" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await apiFetch("/api/projects/" + encodeURIComponent(remove.id), { method: "DELETE" });
            setRemove(null);
            await loadProjects();
            refreshChats();
          } catch (failure) { setError(failure.message); }
          finally { setBusy(false); }
        }}>Delete project</Button>
      </Modal>}
      {move && <Modal title="Move chat" onClose={() => setMove(null)}>
        <Select label="Project" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Recents</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <Button className="mt-3" onClick={() => place(move, { project_id: target || null })}>Move chat</Button>
      </Modal>}
      {action && <ChatActionDialog key={action.type + action.conversation.id} action={action} busy={busy} error={error}
        onClose={() => !busy && setAction(null)} onSubmit={chatAction} />}
    </>
  );
}
