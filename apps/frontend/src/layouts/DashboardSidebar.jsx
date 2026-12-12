import { useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { hasPermission, navForUser } from "../lib/nav";

const iconPaths = {
  message: "M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8z",
  folder: "M3 8V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h18",
  database: "M19 5c0 1.7-3.1 3-7 3s-7-1.3-7-3 3.1-3 7-3 7 1.3 7 3zM5 5v14c0 1.7 3.1 3 7 3s7-1.3 7-3V5M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3",
  plug: "M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8zm6 9v4",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M15 3.1a4 4 0 0 1 0 7.8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  shield: "M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z",
  chart: "M3 16l6-6 4 4 8-8M4 21v-2m5 2v-6m5 6v-3m5 3v-8",
  clipboard: "M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h8",
  flask: "M9 3h6m-5 0v7l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3M8 15h8",
  shieldCheck: "M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11zM9 12l2 2 4-4",
  model: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9",
  diagnostics: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 13h4l2-4 3 6 2-3h5",
  departments: "M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4",
  settings: "M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4",
  account: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  chevron: "m9 18 6-6-6-6",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "m6 6 12 12M18 6 6 18",
  signOut: "M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m5-12 4 4-4 4m4-4H9",
};

const rowClass = "flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 text-sm md:min-h-8";

function SidebarIcon({ name, className = "size-4 shrink-0" }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export default function DashboardSidebar({ user, onSignOut }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef(null);
  const items = navForUser(user);
  const main = items.filter((item) => item.section === "main");
  const admin = items.filter((item) => item.section === "admin");
  const advanced = items.filter((item) => item.section === "advanced");
  const settings = items.filter((item) => item.section === "settings");
  const showPlannedTools = hasPermission(user, "workspace:manage");

  function closeMenu() {
    if (menuOpen) {
      setMenuOpen(false);
      menuButton.current?.focus();
    }
  }

  function renderLink(item) {
    return (
      <li key={item.path}>
        <NavLink
          to={item.path}
          onClick={closeMenu}
          className={`${rowClass} text-content transition-colors hover:bg-subtle aria-[current=page]:bg-accent-subtle aria-[current=page]:font-medium aria-[current=page]:text-accent`}
        >
          <SidebarIcon name={item.icon} />
          <span>{item.label}</span>
        </NavLink>
      </li>
    );
  }

  return (
    <aside
      onKeyDown={(event) => {
        if (event.key === "Escape") closeMenu();
      }}
      className="flex shrink-0 flex-col border-b border-line bg-surface md:h-full md:w-(--sidebar-width) md:border-r md:border-b-0"
    >
      <div className="flex h-12 shrink-0 items-center justify-between px-4 md:h-(--header-height) md:px-5">
        <span className="text-xl font-semibold tracking-tight text-content">EKIP</span>
        <button
          ref={menuButton}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="dashboard-sidebar-menu"
          onClick={() => setMenuOpen(!menuOpen)}
          className={`${rowClass} hover:bg-subtle md:hidden`}
        >
          <SidebarIcon name={menuOpen ? "close" : "menu"} />
          Menu
        </button>
      </div>

      <div
        id="dashboard-sidebar-menu"
        className={`${menuOpen ? "flex" : "hidden"} max-h-[60dvh] min-h-0 flex-col md:flex md:max-h-none md:flex-1`}
      >
        <nav
          aria-label="Main navigation"
          className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain px-3"
        >
          {main.length > 0 && (
            <ul className="space-y-0.5 py-2">{main.map(renderLink)}</ul>
          )}

          {admin.length > 0 && (
            <div className="py-2">
              <h2 id="sidebar-administration" className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted">
                Administration
              </h2>
              <ul aria-labelledby="sidebar-administration" className="space-y-0.5">
                {admin.map(renderLink)}
              </ul>
            </div>
          )}

          {(advanced.length > 0 || showPlannedTools) && (
            <details open className="group/advanced py-2">
              <summary className={`${rowClass} list-none font-semibold hover:bg-subtle [&::-webkit-details-marker]:hidden`}>
                <SidebarIcon
                  name="chevron"
                  className="size-4 shrink-0 text-muted transition-transform group-open/advanced:rotate-90"
                />
                Advanced Tools
              </summary>
              <ul aria-label="Advanced Tools" className="space-y-0.5 pl-4">
                {advanced.map(renderLink)}
                {showPlannedTools && (
                  <>
                    <li className={`${rowClass} text-muted`}>
                      <SidebarIcon name="model" className="mt-0.5 size-4 shrink-0 self-start" />
                      <span>
                        Model Management
                        <span className="block text-xs">Planned</span>
                      </span>
                    </li>
                    <li className={`${rowClass} text-muted`}>
                      <SidebarIcon name="diagnostics" />
                      <span>Evaluation &amp; Diagnostics<span className="sr-only"> (unavailable)</span></span>
                    </li>
                  </>
                )}
              </ul>
            </details>
          )}

          <ul aria-label="Settings" className="space-y-0.5 py-2">
            {settings.map(renderLink)}
          </ul>
        </nav>

        <div className="shrink-0 border-t border-line px-3 py-2">
          <button
            type="button"
            onClick={onSignOut}
            className={`${rowClass} w-full text-muted transition-colors hover:bg-subtle hover:text-danger`}
          >
            <SidebarIcon name="signOut" />
            Sign out
          </button>
        </div>
      </div>
    </aside>
  );
}
