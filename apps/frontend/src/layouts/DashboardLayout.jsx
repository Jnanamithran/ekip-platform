import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { navForUser } from "../lib/nav";
import Avatar from "../components/ui/Avatar";
import { RoleBadge } from "../components/ui/Badge";
import ThemeToggle from "../components/ui/ThemeToggle";

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // RequireAuth (in App) already guarantees `user` exists before
  // this layout renders — this is just a defensive fallback, not the
  // primary guard, so it never calls navigate() during render.
  if (!user) return null;

  const items = navForUser(user);

  return (
    <div className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background md:flex-row">
      <aside className="grid shrink-0 grid-cols-[1fr_auto] items-center border-b border-line bg-surface md:flex md:h-full md:w-(--sidebar-width) md:flex-col md:items-stretch md:border-r md:border-b-0">
        <div className="flex h-12 items-center px-4 md:h-(--header-height) md:px-5">
          <span className="text-xl font-semibold tracking-tight text-content">EKIP</span>
        </div>
        <nav aria-label="Main navigation" className="col-span-2 row-start-2 flex flex-wrap gap-1 px-3 pb-2 md:min-h-0 md:flex-1 md:flex-col md:flex-nowrap md:overflow-y-auto md:pt-3">
          {items.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `rounded-md px-2 py-1.5 text-xs font-medium transition-colors duration-150 md:min-h-10 md:px-3 md:py-2.5 md:text-sm ${
                  isActive
                    ? "bg-accent-subtle text-accent"
                    : "text-muted hover:bg-subtle hover:text-content"
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="col-start-2 row-start-1 px-3 md:border-t md:border-line md:p-3">
          <button
            onClick={() => {
              logout();
              navigate("/login");
            }}
            className="w-full rounded-md px-3 py-2 text-left text-sm text-muted transition-colors duration-150 hover:bg-subtle hover:text-danger"
          >
            Sign out
          </button>
        </div>
      </aside>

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
          <ThemeToggle />
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
