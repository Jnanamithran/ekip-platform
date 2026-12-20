import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import Card from "../ui/Card";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";

export default function ScheduledDriveSync({ connected, canSchedule, folder, departmentId, roleId, identityVerified, roleOptions }) {
  const [report, setReport] = useState(null);
  const [interval, setIntervalSeconds] = useState("300");
  const [extraRoles, setExtraRoles] = useState([]);
  const selectedRoles = [roleId, ...extraRoles.filter((id) => roleOptions.some((role) => role.id === id))];
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let request;
    function refresh() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      apiFetch("/connectors", { signal })
        .then((data) => { if (!signal.aborted) setReport(data); })
        .catch((failure) => { if (!signal.aborted) setError(failure.message); });
    }
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => {
      request?.abort();
      window.clearInterval(timer);
    };
  }, []);

  async function action(path, method, data) {
    setPending(true);
    setError("");
    try {
      await apiFetch(path, { method, body: JSON.stringify(data) });
      setReport(await apiFetch("/connectors"));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function schedule(event) {
    event.preventDefault();
    if (!folder) return;
    action("/connectors", "POST", {
      kind: "drive",
      name: folder.name.slice(0, 80),
      folder_id: folder.id,
      interval_secs: Number(interval),
      department_id: departmentId,
      role_ids: selectedRoles,
    });
  }

  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-sm font-semibold text-content">Scheduled Drive sync</h2>
      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {report?.offline && <p className="text-sm text-secondary">Online sync is disabled in offline mode.</p>}
      {connected && canSchedule && !identityVerified && <p className="text-sm text-secondary">
        Verify your Drive identity before scheduling sync.
      </p>}
      {connected && identityVerified && canSchedule && report && !report.offline && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={schedule}>
          <Select id="drive-sync-interval" label="Sync frequency" value={interval}
            onChange={(event) => setIntervalSeconds(event.target.value)}>
            <option value="300">Every 5 minutes</option>
            <option value="900">Every 15 minutes</option>
            <option value="3600">Every hour</option>
          </Select>
          {roleOptions.some((role) => role.id !== roleId) && (
            <fieldset className="rounded-md border border-line px-3 py-2 text-xs text-content">
              <legend>Additional EKIP roles</legend>
              {roleOptions.filter((role) => role.id !== roleId).map((role) => (
                <label className="flex items-center gap-2" key={role.id}>
                  <input type="checkbox" checked={extraRoles.includes(role.id)} onChange={(event) =>
                    setExtraRoles((ids) => event.target.checked ? [...ids, role.id] : ids.filter((id) => id !== role.id))
                  } />
                  {role.name}
                </label>
              ))}
            </fieldset>
          )}
          <Button size="sm" type="submit" disabled={pending || !folder || !departmentId || !roleId}>
            {folder ? "Schedule " + folder.name : "Open a folder to schedule"}
          </Button>
        </form>
      )}
      {!report && !error && <p className="text-xs text-muted" role="status">Loading sync health</p>}
      {report?.sources.filter(({ kind }) => kind === "drive").map((source) => (
        <article className="space-y-1 rounded-md border border-line p-3 text-sm" key={source.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="break-words font-medium text-content">{source.name}</h3>
            <Badge tone={source.last_error ? "warning" : "neutral"}>
              {!source.enabled ? "Paused" : report.offline ? "Offline" : source.last_error ? "Needs attention"
                : new Date(source.lease_until || 0) > new Date() ? "Syncing" : "Scheduled"}
            </Badge>
          </div>
          <p className="text-xs text-secondary">{source._count.files} tracked files</p>
          {source.last_success && <p className="text-xs text-secondary">
            Last successful scan {new Date(source.last_success).toLocaleString()}
          </p>}
          {source.enabled && !report.offline && <p className="text-xs text-secondary">
            Next scan {new Date(source.next_sync_at).toLocaleString()}
          </p>}
          {source.last_error && <p className="text-xs text-danger">{source.last_error}</p>}
          <Button size="sm" variant="secondary" disabled={pending || report.offline}
            onClick={() => action("/connectors/" + encodeURIComponent(source.id), "PATCH", { enabled: !source.enabled })}>
            {source.enabled ? "Pause" : "Resume"}
          </Button>
        </article>
      ))}
    </Card>
  );
}
