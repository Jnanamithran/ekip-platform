import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  BookMarked,
  ChevronDown,
  Database,
  FlaskConical,
  FolderOpen,
  GitCompareArrows,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  SquarePen,
  Trash2,
  Pencil,
  User,
  X,
} from "lucide-react";
import { ADMIN_TABS, hasPermission, navForUser } from "../lib/nav";
import Avatar from "../components/ui/Avatar";

const ICONS = {
  ask: MessageSquare,
  prompts: BookMarked,
  documents: FolderOpen,
  compare: GitCompareArrows,
  "data-sources": Database,
  playground: FlaskConical,
  simulator: ShieldCheck,
  admin: SlidersHorizontal,
  settings: Settings,
};

const GROUPS = [
  { label: "Workspace", items: ["Ask", "Prompt Library", "Documents", "Compare"] },
  { label: "Tools", items: ["Data Sources", "RAG Playground", "Permission Simulator"] },
  { label: "System", items: ["Admin Console", "Settings"] },
];

const ADMIN_ROUTE_PREFIXES = ["/app/admin", ...ADMIN_TABS.map((tab) => tab.path)];

function displayThreadTitle(thread) {
  const title = thread?.title?.trim();
  if (!title || title === "New conversation") return "New Chat";
  return title;
}

export default function DashboardSidebar({ user, onSignOut, mobileOpen, onCloseMobile }) {
  const navigate = useNavigate();
  const location = useLocation();
  const items = navForUser(user);
  const [threads, setThreads] = useState([]);
  const [activeThread, setActiveThread] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [threadMenu, setThreadMenu] = useState("");
  const [allOpen, setAllOpen] = useState(false);
  const [search, setSearch] = useState("");
  const accountRef = useRef(null);
  const threadListRef = useRef(null);

  useEffect(() => {
    const sync = (event) => {
      setThreads(event.detail?.conversations || []);
      setActiveThread(event.detail?.conversationId || "");
    };
    const activate = (event) => {
      const { action, id } = event.detail || {};
      if (action === "new") {
        navigate("/app/ask?new=1");
        onCloseMobile?.();
      }
      if (action === "open") {
        navigate(`/app/ask?thread=${encodeURIComponent(id)}`);
        onCloseMobile?.();
      }
      if (action === "view-all") setAllOpen(true);
    };
    window.addEventListener("ekip:threads", sync);
    window.addEventListener("ekip:thread-action", activate);
    return () => {
      window.removeEventListener("ekip:threads", sync);
      window.removeEventListener("ekip:thread-action", activate);
    };
  }, [navigate, onCloseMobile]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (location.pathname.includes("/ask")) {
          window.dispatchEvent(new CustomEvent("ekip:thread-action", { detail: { action: "new" } }));
        } else {
          navigate("/app/ask?new=1");
        }
      }
      if (event.key === "Escape") {
        setAllOpen(false);
        setAccountOpen(false);
        setThreadMenu("");
        onCloseMobile?.();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location.pathname, navigate, onCloseMobile]);

  useEffect(() => {
    function handleOutside(event) {
      if (accountOpen && accountRef.current && !accountRef.current.contains(event.target)) {
        setAccountOpen(false);
      }
      if (threadMenu && threadListRef.current && !threadListRef.current.contains(event.target)) {
        setThreadMenu("");
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [accountOpen, threadMenu]);

  const linkByLabel = Object.fromEntries(items.filter((item) => !item.hiddenInSidebar).map((item) => [item.label, item]));
  const filteredThreads = threads.filter((thread) =>
    displayThreadTitle(thread).toLowerCase().includes(search.toLowerCase())
  );
  const threadActions = hasPermission(user, "documents:search")
    ? [
        { key: "share", label: "Share", icon: Share2 },
        { key: "rename", label: "Rename", icon: Pencil },
        { key: "delete", label: "Delete", icon: Trash2 },
      ]
    : [
        { key: "rename", label: "Rename", icon: Pencil },
        { key: "delete", label: "Delete", icon: Trash2 },
      ];

  const isAdminRoute = ADMIN_ROUTE_PREFIXES.some((prefix) => location.pathname.startsWith(prefix));
  const workspaceLabel = user?.workspace_name || user?.organization_name || "Workspace";

  function renderNavItem(item) {
    if (!item) return null;
    const Icon = ICONS[item.icon] || FolderOpen;
    const forceActive = item.path === "/app/admin" && isAdminRoute;

    return (
      <NavLink
        key={item.path}
        to={item.path}
        onClick={() => onCloseMobile?.()}
        className={({ isActive }) => {
          const active = isActive || forceActive;
          return `flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors duration-150 ${
            active
              ? "bg-hero-tint font-medium text-hero-text"
              : "text-secondary hover:bg-subtle hover:text-content"
          }`;
        }}
      >
        <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span className="truncate">{item.label}</span>
      </NavLink>
    );
  }

  const sidebarContent = (
    <aside className="flex h-full w-[252px] shrink-0 flex-col border-r border-line bg-rail">
      {/* Top Brand Row */}
      <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line px-4">
        <div className="grid size-6 shrink-0 place-items-center rounded-md bg-[var(--hero)] font-display text-[11px] font-bold tracking-tight text-[var(--cta-text)]">
          E
        </div>
        <span className="font-display text-sm font-semibold tracking-tight text-content">
          EKIP
        </span>
        <span className="ml-auto max-w-[110px] truncate rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
          {workspaceLabel}
        </span>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-content md:hidden"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        )}
      </div>

      {/* Navigation + Recent Chats */}
      <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {GROUPS.map((group) => {
          const visibleItems = group.items.map((name) => linkByLabel[name]).filter(Boolean);
          if (!visibleItems.length) return null;
          return (
            <section key={group.label} className="pt-4 first:pt-3">
              <h2 className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                {group.label}
              </h2>
              <div className="space-y-0.5">{visibleItems.map(renderNavItem)}</div>
            </section>
          );
        })}

        {/* Inline Recent Chats */}
        <section ref={threadListRef} className="pt-5">
          <div className="flex h-7 items-center justify-between px-2.5">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              RECENT CHATS
            </h2>
            <button
              type="button"
              title="New thread ⌘N"
              aria-label="New thread ⌘N"
              onClick={() => {
                if (location.pathname.includes("/ask")) {
                  window.dispatchEvent(new CustomEvent("ekip:thread-action", { detail: { action: "new" } }));
                } else {
                  navigate("/app/ask?new=1");
                }
                onCloseMobile?.();
              }}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-subtle hover:text-content"
            >
              <SquarePen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-1 space-y-0.5">
            {threads.slice(0, 5).map((thread) => {
              const isCurrent = thread.id === activeThread && location.pathname.includes("/ask");
              const threadTitle = displayThreadTitle(thread);
              return (
                <div key={thread.id} className="group/thread relative flex h-8 items-center">
                  <button
                    type="button"
                    title={threadTitle}
                    aria-current={isCurrent ? "page" : undefined}
                    onClick={() => {
                      window.dispatchEvent(
                        new CustomEvent("ekip:thread-action", { detail: { action: "open", id: thread.id } })
                      );
                    }}
                    className={`h-8 min-w-0 flex-1 truncate rounded-lg px-2.5 pr-7 text-left text-[13px] transition-colors ${
                      isCurrent
                        ? "bg-subtle font-medium text-content"
                        : "text-secondary hover:bg-subtle hover:text-content"
                    }`}
                  >
                    {thread.shared ? "Shared · " : ""}
                    {threadTitle}
                  </button>
                  {!thread.shared && (
                    <button
                      type="button"
                      aria-label={`Actions for ${threadTitle}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setThreadMenu(threadMenu === thread.id ? "" : thread.id);
                      }}
                      className="absolute right-1 inline-flex size-6 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:bg-surface hover:text-content group-hover/thread:opacity-100 focus:opacity-100"
                    >
                      <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  )}
                  {threadMenu === thread.id && (
                    <div className="absolute top-8 right-0 z-30 min-w-36 rounded-lg border border-line bg-surface p-1 shadow-xl">
                      {threadActions.map(({ key, label, icon: ActionIcon }) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setThreadMenu("");
                            window.dispatchEvent(
                              new CustomEvent("ekip:thread-action", { detail: { action: key, thread } })
                            );
                          }}
                          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-subtle ${
                            key === "delete" ? "text-danger" : "text-content"
                          }`}
                        >
                          <ActionIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {threads.length === 0 && (
              <p className="px-2.5 py-1.5 text-xs text-muted">No recent threads yet.</p>
            )}
            {threads.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setAllOpen(true);
                }}
                className="flex h-7 w-full items-center justify-between rounded-lg px-2.5 text-xs text-muted transition-colors hover:bg-subtle hover:text-content"
              >
                <span>View all</span>
                <span className="font-mono text-[11px]">{threads.length}</span>
              </button>
            )}
          </div>
        </section>
      </nav>

      {/* Pinned Sidebar Footer */}
      <div ref={accountRef} className="relative shrink-0 border-t border-line p-2.5">
        {accountOpen && (
          <div className="absolute right-2.5 bottom-[calc(100%+6px)] left-2.5 z-30 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
            <NavLink
              to="/app/account"
              onClick={() => {
                setAccountOpen(false);
                onCloseMobile?.();
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-content transition-colors hover:bg-subtle"
            >
              <User className="size-4 text-secondary" strokeWidth={1.75} aria-hidden="true" />
              <span>Account</span>
            </NavLink>
            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                onSignOut();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-secondary transition-colors hover:bg-subtle hover:text-content"
            >
              <LogOut className="size-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => setAccountOpen((open) => !open)}
          aria-expanded={accountOpen}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-subtle"
        >
          <Avatar name={user.email || user.name} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-content">
              {user.email || user.name}
            </span>
            <span className="mt-0.5 inline-flex items-center rounded border border-line bg-surface px-1.5 py-0 text-[10px] font-medium text-secondary">
              {user.is_owner ? "Owner" : user.role || "Member"}
            </span>
          </span>
          <ChevronDown
            className={`size-3.5 shrink-0 text-muted transition-transform ${accountOpen ? "rotate-180" : ""}`}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop Permanent Sidebar */}
      <div className="hidden h-full shrink-0 md:block">{sidebarContent}</div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-overlay md:hidden"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onCloseMobile?.();
          }}
        >
          {sidebarContent}
        </div>
      )}

      {/* View All Threads Search Modal */}
      {allOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-overlay px-4 pt-[12vh]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAllOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="All conversations"
            className="w-full max-w-lg overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <input
                autoFocus
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search recent conversations..."
                className="w-full bg-transparent text-sm text-content outline-none placeholder:text-muted"
              />
              <kbd className="rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">
                ESC
              </kbd>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-2">
              {filteredThreads.map((thread) => {
                const isCurrent = thread.id === activeThread;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => {
                      setAllOpen(false);
                      window.dispatchEvent(
                        new CustomEvent("ekip:thread-action", { detail: { action: "open", id: thread.id } })
                      );
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-subtle ${
                      isCurrent ? "bg-subtle font-medium text-content" : "text-secondary hover:text-content"
                    }`}
                  >
                    <span className="truncate">
                      {thread.shared ? "Shared · " : ""}
                      {displayThreadTitle(thread)}
                    </span>
                    {thread.updated_at && (
                      <span className="shrink-0 font-mono text-[11px] text-muted">
                        {new Date(thread.updated_at).toLocaleDateString()}
                      </span>
                    )}
                  </button>
                );
              })}
              {filteredThreads.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-muted">
                  No conversations match &ldquo;{search}&rdquo;.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
