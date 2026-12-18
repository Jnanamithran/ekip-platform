import { Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import Avatar from "../components/ui/Avatar";
import { RoleBadge } from "../components/ui/Badge";
import ThemeToggle from "../components/ui/ThemeToggle";
import DashboardSidebar from "./DashboardSidebar";
import CommandPalette from "../components/ui/CommandPalette";

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // RequireAuth (in App) already guarantees `user` exists before
  // this layout renders — this is just a defensive fallback, not the
  // primary guard, so it never calls navigate() during render.
  if (!user) return null;

  return (
    <div className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background md:flex-row">
      <DashboardSidebar
        user={user}
        onSignOut={() => {
          logout();
          navigate("/login");
        }}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-(--header-height) shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Avatar name={user.email || user.name} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">{user.email || user.name}</span>
              <span className="truncate text-xs text-muted">{user.department || "Department"}</span>
            </div>
            <RoleBadge role={user.role} />
          </div>
          <div className="flex items-center gap-2">
            <CommandPalette user={user} />
            <ThemeToggle />
          </div>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
