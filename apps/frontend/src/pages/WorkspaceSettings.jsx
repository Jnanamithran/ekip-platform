import { useCallback, useEffect, useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import PageTransition from "../components/motion/PageTransition";
import StaggerList, { StaggerItem } from "../components/motion/StaggerList";
import { apiFetch } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import { RoleBadge } from "../components/ui/Badge";
import { useTheme } from "../hooks/useTheme";

export default function WorkspaceSettings() {
  const { theme, setTheme } = useTheme();
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [dashboard, setDashboard] = useState(null);
  const [workspaceName, setWorkspaceName] = useState("");
  const [loading, setLoading] = useState(true);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);

  const loadWorkspaces = useCallback(() => {
    setLoading(true);
    setError("");
    let active = true;
    apiFetch("/admin/workspaces")
      .then(({ workspaces: result }) => {
        if (!active) return;
        setWorkspaces(result);
        setDashboardLoading(Boolean(result[0]));
        setWorkspaceId(result[0]?.id || "");
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => loadWorkspaces(), [loadWorkspaces]);

  useEffect(() => {
    if (!workspaceId) return undefined;
    let active = true;
    apiFetch(`/admin/workspaces/${encodeURIComponent(workspaceId)}`)
      .then(({ workspace }) => {
        if (!active) return;
        setDashboard(workspace);
        setWorkspaceName(workspace.name);
      })
      .catch((loadError) => {
        if (active) setSaveError(loadError.message);
      })
      .finally(() => {
        if (active) setDashboardLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  async function saveWorkspaceName(event) {
    event.preventDefault();
    if (!dashboard || !workspaceName.trim() || saving) return;

    setSaving(true);
    setSaveError("");
    setSaved(false);
    try {
      const { workspace } = await apiFetch(
        `/admin/workspaces/${encodeURIComponent(dashboard.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: workspaceName }),
        }
      );
      setWorkspaceName(workspace.name);
      setDashboard((current) => ({ ...current, name: workspace.name }));
      setWorkspaces((current) =>
        current.map((item) =>
          item.id === workspace.id ? { ...item, name: workspace.name } : item
        )
      );
      setSaved(true);
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Settings</h1>
          <p className="text-sm text-secondary">
            Appearance preferences and configuration for your organization’s workspaces.
          </p>
        </div>
        {!loading && workspaces.length > 1 && (
          <Select
            label="Select workspace"
            value={workspaceId}
            onChange={(event) => {
              setDashboardLoading(true);
              setSaveError("");
              setSaved(false);
              setWorkspaceId(event.target.value);
            }}
            wrapperClassName="w-full sm:min-w-52"
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {/* Appearance Theme Selector */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-content">Appearance</h2>
            <p className="mt-1 text-xs text-secondary">
              Choose the interface theme for this device. Synced with the header toggle.
            </p>
          </div>
          <span className="font-mono text-[11px] uppercase text-muted">
            Active: {theme}
          </span>
        </div>

        <div className="mt-4 grid max-w-lg grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            {
              id: "dark",
              label: "Vermilion Dark",
              subtitle: "#0F0F10 canvas · #FF7A55 hero",
              icon: Moon,
            },
            {
              id: "light",
              label: "Warm Light",
              subtitle: "#FAFAF8 canvas · #E4572E hero",
              icon: Sun,
            },
          ].map(({ id, label, subtitle, icon: Icon }) => {
            const selected = theme === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={selected}
                onClick={() => setTheme(id)}
                className={`group flex flex-col rounded-xl border p-2.5 text-left transition-colors ${
                  selected
                    ? "border-hero/40 bg-hero-tint/40 ring-1 ring-hero/40"
                    : "border-line bg-surface hover:border-control"
                }`}
              >
                <div
                  className={`mb-2.5 flex h-20 w-full flex-col gap-1.5 rounded-lg border p-2 ${
                    id === "dark"
                      ? "border-[#27272B] bg-[#0F0F10]"
                      : "border-[#E4E2DA] bg-[#FAFAF8]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`h-2 w-12 rounded-sm ${
                        id === "dark" ? "bg-[#27272B]" : "bg-[#E4E2DA]"
                      }`}
                    />
                    <span
                      className={`size-2.5 rounded-full ${
                        id === "dark" ? "bg-[#FF7A55]" : "bg-[#E4572E]"
                      }`}
                    />
                  </div>
                  <div className="flex flex-1 gap-1.5">
                    <span
                      className={`w-6 rounded-sm border ${
                        id === "dark"
                          ? "border-[#27272B] bg-[#141416]"
                          : "border-[#E4E2DA] bg-[#F4F3EF]"
                      }`}
                    />
                    <span
                      className={`flex-1 rounded-sm border ${
                        id === "dark"
                          ? "border-[#27272B] bg-[#18181B]"
                          : "border-[#E4E2DA] bg-[#FFFFFF]"
                      }`}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5">
                    <Icon className="size-3.5 text-secondary" strokeWidth={1.75} aria-hidden="true" />
                    <span className="text-xs font-medium text-content">{label}</span>
                  </div>
                  {selected && (
                    <span className="inline-flex size-4 items-center justify-center rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)]">
                      <Check className="size-2.5" strokeWidth={2.5} aria-hidden="true" />
                    </span>
                  )}
                </div>
                <span className="mt-0.5 px-0.5 text-[11px] text-muted">{subtitle}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {loading ? (
        <p role="status" className="text-sm text-muted">Loading workspace data…</p>
      ) : error ? (
        <StatusBanner
          tone="error"
          title="Could not load workspaces"
          message={error}
          onRetry={loadWorkspaces}
        />
      ) : !workspaces.length ? (
        <Card className="p-5 text-sm text-muted">No workspaces found for this organization.</Card>
      ) : dashboardLoading ? (
        <p role="status" className="text-sm text-muted">Loading dashboard…</p>
      ) : dashboard ? (
        <>
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Organization
              </p>
              <p className="mt-1 text-sm font-medium text-content">
                {dashboard.organization_name}
              </p>
              <p className="mt-4 text-[11px] font-medium uppercase tracking-wider text-muted">
                Workspace
              </p>
              <p className="mt-1 font-display text-lg font-semibold wrap-anywhere text-content">
                {dashboard.name}
              </p>
            </div>

            <form onSubmit={saveWorkspaceName} className="flex min-w-0 flex-wrap items-end gap-2">
              <label className="flex max-w-full flex-col gap-1.5 text-xs font-medium text-secondary">
                Edit workspace name
                <input
                  required
                  maxLength={120}
                  value={workspaceName}
                  onChange={(event) => {
                    setWorkspaceName(event.target.value);
                    setSaved(false);
                  }}
                  className="form-control w-64"
                />
              </label>
              <Button type="submit" disabled={saving || !workspaceName.trim()}>
                {saving ? "Saving…" : "Save name"}
              </Button>
            </form>

            {saveError && (
              <div className="w-full">
                <StatusBanner tone="error" message={saveError} onDismiss={() => setSaveError("")} />
              </div>
            )}
            {saved && (
              <div className="w-full">
                <StatusBanner
                  tone="success"
                  message="Workspace name updated."
                  onDismiss={() => setSaved(false)}
                />
              </div>
            )}
          </Card>

          <StaggerList className="grid gap-4 sm:grid-cols-3" aria-label="Workspace totals">
            {[
              { label: "Members", value: dashboard.stats.members },
              { label: "Departments", value: dashboard.stats.departments },
              { label: "Documents", value: dashboard.stats.documents },
            ].map((metric) => (
              <StaggerItem key={metric.label}>
                <Card className="p-5">
                  <p className="text-xs font-medium text-muted">{metric.label}</p>
                  <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-content">
                    {metric.value}
                  </p>
                </Card>
              </StaggerItem>
            ))}
          </StaggerList>

          <Card className="overflow-hidden">
            <div className="border-b border-line bg-rail px-5 py-3">
              <h2 className="text-sm font-semibold text-content">Departments and members</h2>
            </div>
            {dashboard.departments.length ? (
              <div className="divide-y divide-line">
                {dashboard.departments.map((department) => (
                  <section key={department.id} className="p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-medium text-content">{department.name}</h3>
                      <span className="font-mono text-xs text-muted">
                        {department.member_count} members · {department.document_count} documents
                      </span>
                    </div>
                    {department.members.length ? (
                      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                        {department.members.map((member) => (
                          <li
                            key={member.id}
                            className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-2"
                          >
                            <span className="truncate text-[13px] text-content">{member.email}</span>
                            <RoleBadge role={member.role} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 text-xs text-muted">No members in this department.</p>
                    )}
                  </section>
                ))}
              </div>
            ) : (
              <p className="p-5 text-sm text-muted">No departments in this workspace yet.</p>
            )}
          </Card>
        </>
      ) : null}
    </PageTransition>
  );
}
