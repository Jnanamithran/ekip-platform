import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import Card from "../ui/Card";
import Modal from "../ui/Modal";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";

function formatFrequency(seconds) {
  if (seconds === 300) return "Every 5 min";
  if (seconds === 900) return "Every 15 min";
  if (seconds === 3600) return "Every hour";
  if (!seconds) return "—";
  return seconds % 60 === 0 ? `Every ${seconds / 60} min` : `Every ${seconds}s`;
}

function formatRoles(roleIds, roleOptions) {
  if (!Array.isArray(roleIds) || !roleIds.length) return "Owner only";
  const byId = new Map((roleOptions || []).map((r) => [r.id, r.name]));
  return roleIds.map((id) => byId.get(id) || "Role").join(", ");
}

function DriveLogo({ className = "size-4 shrink-0" }) {
  return (
    <svg className={className} viewBox="0 0 87.3 78" aria-hidden="true">
      <path fill="#0066da" d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" />
      <path fill="#00ac47" d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" />
      <path fill="#ea4335" d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" />
      <path fill="#00832d" d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" />
      <path fill="#2684fc" d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" />
      <path fill="#ffba00" d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" />
    </svg>
  );
}

export default function ScheduledDriveSync({
  connected,
  canSchedule,
  folder,
  folderPath,
  departmentId,
  roleId,
  identityVerified,
  roleOptions = [],
}) {
  const [report, setReport] = useState(null);
  const [interval, setIntervalSeconds] = useState("300");
  const [extraRoles, setExtraRoles] = useState([]);
  const selectedRoles = [roleId, ...extraRoles.filter((id) => roleOptions.some((role) => role.id === id))].filter(Boolean);
  const [error, setError] = useState("");
  const [actionErrors, setActionErrors] = useState({});
  const [pendingId, setPendingId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editInterval, setEditInterval] = useState("300");
  const [editExtraRoles, setEditExtraRoles] = useState([]);
  const inFlight = useRef(null);

  const refresh = useCallback(async () => {
    if (document.hidden || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const data = await apiFetch("/connectors", { signal: controller.signal });
      setReport(data);
      setError("");
    } catch (failure) {
      if (failure?.name !== "AbortError") setError(failure.message);
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 15000);
    const onVisibility = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      inFlight.current?.abort();
    };
  }, [refresh]);

  async function action(id, path, method, data) {
    setPendingId(id);
    setActionErrors((prev) => ({ ...prev, [id]: "" }));
    try {
      await apiFetch(path, { method, body: JSON.stringify(data) });
      inFlight.current?.abort();
      inFlight.current = null;
      await refresh();
      return true;
    } catch (failure) {
      setActionErrors((prev) => ({ ...prev, [id]: failure.message }));
      return false;
    } finally {
      setPendingId(null);
    }
  }

  async function schedule(event) {
    event.preventDefault();
    if (!folder) return;
    const ok = await action("create", "/connectors", "POST", {
      kind: "drive",
      name: folder.name.slice(0, 80),
      folder_id: folder.id,
      folder_path: folderPath || folder.name,
      interval_secs: Number(interval),
      department_id: departmentId,
      role_ids: selectedRoles,
    });
    if (ok) setExtraRoles([]);
  }

  function openEdit(source) {
    setEditing(source);
    setEditInterval(String(source.interval_secs || 300));
    setEditExtraRoles((source.role_ids || []).filter((id) => id !== roleId));
    setActionErrors((prev) => ({ ...prev, [source.id]: "" }));
  }

  async function saveEdit(event) {
    event.preventDefault();
    if (!editing) return;
    const roleIds = [roleId, ...editExtraRoles.filter((id) => roleOptions.some((r) => r.id === id))].filter(Boolean);
    const ok = await action(editing.id, `/connectors/${encodeURIComponent(editing.id)}`, "PATCH", {
      interval_secs: Number(editInterval),
      role_ids: roleIds,
    });
    if (ok) setEditing(null);
  }

  const driveSources = report?.sources?.filter(({ kind }) => kind === "drive") ?? [];
  const alreadyScheduled = Boolean(
    folder && driveSources.some((s) => s.folder_id === folder.id)
  );

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <DriveLogo className="size-4 shrink-0" />
          <h2 className="text-base font-semibold text-content">Scheduled Drive syncs</h2>
        </div>
        {report?.offline && <Badge tone="neutral">Offline mode</Badge>}
      </div>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {report?.offline && <p className="text-sm text-secondary">Online sync is disabled in offline mode.</p>}
      {connected && canSchedule && !identityVerified && (
        <p className="text-sm text-secondary">Verify your Drive identity before scheduling sync.</p>
      )}

      {connected && identityVerified && canSchedule && report && !report.offline && (
        <form className="space-y-3 rounded-lg border border-line bg-rail/40 p-4" onSubmit={schedule}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[12rem]">
              <Select id="drive-sync-interval" label="Sync frequency" value={interval}
                onChange={(event) => setIntervalSeconds(event.target.value)}>
                <option value="300">Every 5 minutes</option>
                <option value="900">Every 15 minutes</option>
                <option value="3600">Every hour</option>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {actionErrors.create && (
                <span role="alert" className="text-xs text-danger">{actionErrors.create}</span>
              )}
              <Button size="sm" type="submit" disabled={pendingId === "create" || !folder || !departmentId || !roleId || alreadyScheduled}>
                {!folder ? "Open a folder to schedule" : alreadyScheduled ? `${folder.name} already scheduled` : `Keep "${folder.name}" synced`}
              </Button>
            </div>
          </div>
          {roleOptions.some((role) => role.id !== roleId) && (
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-2.5 text-xs text-content">
              <legend className="pr-2 text-xs font-medium text-secondary">Additional EKIP roles (defaults to Owner only):</legend>
              {roleOptions.filter((role) => role.id !== roleId).map((role) => (
                <label className="inline-flex items-center gap-1.5" key={role.id}>
                  <input type="checkbox" checked={extraRoles.includes(role.id)} onChange={(event) =>
                    setExtraRoles((ids) => event.target.checked ? [...ids, role.id] : ids.filter((id) => id !== role.id))
                  } />
                  {role.name}
                </label>
              ))}
            </fieldset>
          )}
        </form>
      )}

      {!report && !error && <p className="text-sm text-muted" role="status">Loading scheduled syncs…</p>}

      {report && driveSources.length === 0 && (
        <p className="text-sm text-muted">No Google Drive folders are scheduled to sync yet.</p>
      )}

      {driveSources.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-subtle text-xs font-medium text-secondary">
              <tr>
                <th className="px-3 py-2.5">Folder path</th>
                <th className="px-3 py-2.5">Roles</th>
                <th className="px-3 py-2.5">Frequency</th>
                <th className="px-3 py-2.5">Files</th>
                <th className="px-3 py-2.5">Last scan</th>
                <th className="px-3 py-2.5">Next scan</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {driveSources.map((source) => {
                const syncing = source.enabled && !report.offline && new Date(source.lease_until || 0) > new Date();
                const statusLabel = !source.enabled ? "Paused" : report.offline ? "Offline"
                  : source.last_error ? "Needs attention" : syncing ? "Syncing" : "Scheduled";
                const busy = pendingId === source.id;
                return (
                  <tr key={source.id} className="align-top">
                    <td className="px-3 py-3 font-medium text-content">
                      <div className="flex items-center gap-2">
                        <DriveLogo className="size-4 shrink-0" />
                        <span className="break-words">{source.folder_path || source.name}</span>
                      </div>
                      {source.last_error && (
                        <p className="mt-1 text-xs font-normal text-danger">{source.last_error}</p>
                      )}
                      {actionErrors[source.id] && (
                        <p role="alert" className="mt-1 text-xs font-normal text-danger">{actionErrors[source.id]}</p>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-secondary">{formatRoles(source.role_ids, roleOptions)}</td>
                    <td className="px-3 py-3 text-xs text-secondary whitespace-nowrap">{formatFrequency(source.interval_secs)}</td>
                    <td className="px-3 py-3 tabular-nums text-secondary">{source._count?.files ?? 0}</td>
                    <td className="px-3 py-3 text-xs text-secondary whitespace-nowrap">
                      {source.last_success ? new Date(source.last_success).toLocaleString() : "Pending"}
                    </td>
                    <td className="px-3 py-3 text-xs text-secondary whitespace-nowrap">
                      {source.enabled && !report.offline && source.next_sync_at
                        ? new Date(source.next_sync_at).toLocaleString()
                        : "—"}
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={statusLabel === "Needs attention" ? "warning" : statusLabel === "Scheduled" ? "success" : "neutral"}>
                        {statusLabel}
                      </Badge>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button size="sm" variant="secondary" disabled={busy || report.offline || !source.enabled}
                          onClick={() => action(source.id, `/connectors/${encodeURIComponent(source.id)}`, "PATCH", { enabled: true })}>
                          Sync now
                        </Button>
                        <Button size="sm" variant="secondary" disabled={busy || report.offline}
                          onClick={() => action(source.id, `/connectors/${encodeURIComponent(source.id)}`, "PATCH", { enabled: !source.enabled })}>
                          {source.enabled ? "Pause" : "Resume"}
                        </Button>
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => openEdit(source)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="danger" disabled={busy}
                          onClick={() => {
                            if (window.confirm(
                              `Delete scheduled sync for "${source.folder_path || source.name}"? Future syncs will stop. Existing imported documents remain in EKIP, but Drive-synced copies will be hidden because their Google permissions can no longer be refreshed.`
                            )) {
                              action(source.id, `/connectors/${encodeURIComponent(source.id)}`, "DELETE", {});
                            }
                          }}>
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <Modal title={`Edit sync: ${editing.folder_path || editing.name}`} busy={pendingId === editing.id}
          onClose={() => setEditing(null)}>
          <form className="space-y-4" onSubmit={saveEdit}>
            <Select id="edit-drive-sync-interval" label="Sync frequency" value={editInterval}
              onChange={(event) => setEditInterval(event.target.value)}>
              <option value="300">Every 5 minutes</option>
              <option value="900">Every 15 minutes</option>
              <option value="3600">Every hour</option>
            </Select>
            {roleOptions.some((role) => role.id !== roleId) && (
              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-secondary">Additional EKIP roles</legend>
                <div className="flex flex-wrap gap-3 text-sm">
                  {roleOptions.filter((role) => role.id !== roleId).map((role) => (
                    <label className="inline-flex items-center gap-1.5" key={role.id}>
                      <input type="checkbox" checked={editExtraRoles.includes(role.id)} onChange={(event) =>
                        setEditExtraRoles((ids) => event.target.checked ? [...ids, role.id] : ids.filter((id) => id !== role.id))
                      } />
                      {role.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {actionErrors[editing.id] && <StatusBanner tone="error" message={actionErrors[editing.id]} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={pendingId === editing.id}>Save changes</Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
}
