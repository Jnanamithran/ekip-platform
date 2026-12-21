import { useState } from "react";
import { CircleHelp, Menu } from "lucide-react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { ADMIN_TABS, hasPermission, isAdminArea } from "../lib/nav";
import KnowledgeNotifications from "../components/documents/KnowledgeNotifications";
import AdminPageGuide from "../components/account/AdminPageGuide";
import OnboardingTour from "../components/account/OnboardingTour";
import DashboardSidebar from "./DashboardSidebar";
import CommandPalette from "../components/ui/CommandPalette";
import StatusBanner from "../components/ui/StatusBanner";

const ROUTE_TITLES = {
  "/app/ask": "Ask",
  "/app/prompts": "Prompt Library",
  "/app/upload": "Documents",
  "/app/compare": "Compare",
  "/app/data-sources": "Data Sources",
  "/app/integrations": "Google Drive",
  "/app/playground": "RAG Playground",
  "/app/permission-simulator": "Permission Simulator",
  "/app/settings": "Settings",
  "/app/account": "Account & Preferences",
};

function getBreadcrumb(pathname, search) {
  if (pathname.startsWith("/app/admin")) {
    const params = new URLSearchParams(search);
    const tabId = params.get("tab");
    const tab = ADMIN_TABS.find((t) => t.id === tabId);
    return tab ? ["Admin Panel", tab.label] : ["Admin Panel"];
  }
  const adminTab = ADMIN_TABS.find((t) => pathname.startsWith(t.path));
  if (adminTab) return ["Admin Panel", adminTab.label];

  const exact = ROUTE_TITLES[pathname];
  if (exact) return [exact];

  const slug = pathname.split("/").filter(Boolean).at(-1)?.replaceAll("-", " ") || "Workspace";
  return [slug.replace(/\b\w/g, (c) => c.toUpperCase())];
}

export default function DashboardLayout() {
  const { user, logout, bootstrapError, revalidate } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // RequireAuth (in App) already guarantees `user` exists before
  // this layout renders.
  if (!user) return null;

  const isAskView = location.pathname.includes("/ask");
  const isAdminConsolePage = location.pathname === "/app/admin" ||
    ADMIN_TABS.some((tab) => tab.path.split("?")[0] === location.pathname);
  const crumbs = getBreadcrumb(location.pathname, location.search);

  return (
    <div className="flex h-dvh min-w-0 overflow-hidden bg-background">
      <DashboardSidebar
        user={user}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSignOut={() => {
          logout();
          navigate("/login");
        }}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line bg-background px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5 text-[13px]">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary hover:bg-subtle hover:text-content md:hidden"
            >
              <Menu className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
              <span className="hidden text-muted sm:inline">EKIP</span>
              <span className="hidden text-muted sm:inline" aria-hidden="true">/</span>
              {crumbs.map((part, index) => (
                <span key={part} className="flex min-w-0 items-center gap-1.5">
                  {index > 0 && <span className="text-muted" aria-hidden="true">/</span>}
                  <span
                    className={`truncate ${
                      index === crumbs.length - 1
                        ? "font-medium text-content"
                        : "text-secondary"
                    }`}
                  >
                    {part}
                  </span>
                </span>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2" data-tour="command-palette">
            {hasPermission(user, "documents:search") && <KnowledgeNotifications />}
            {isAdminArea(location.pathname) && (
              <button type="button" aria-label="Show page guide" title="Show page guide"
                className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-secondary hover:bg-subtle"
                onClick={() => window.dispatchEvent(new Event("ekip:admin-guide"))}>
                <CircleHelp className="size-4" aria-hidden="true" />
              </button>
            )}
            <CommandPalette user={user} />
          </div>
        </header>

        {bootstrapError && <div className="px-4 pt-3">
          <StatusBanner tone="error" title="Workspace settings could not load" message={bootstrapError}
            onRetry={() => revalidate().catch(() => {})} />
        </div>}
        <main className={
            isAskView
              ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              : "min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8"
          }>
          {isAdminArea(location.pathname) && !isAdminConsolePage ? (
            <div className="min-w-0" data-admin-guide="content"><Outlet /></div>
          ) : <Outlet />}
        </main>
      </div>
      <OnboardingTour />
      <AdminPageGuide />
    </div>
  );
}
