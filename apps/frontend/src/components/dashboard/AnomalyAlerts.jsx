import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../../lib/apiClient";

export default function AnomalyAlerts() {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    let poll;
    async function refresh() {
      try {
        const result = await apiFetch("/admin/audit/alerts", { signal: controller.signal });
        if (!controller.signal.aborted) setAlerts(result.alerts);
      } catch {
        if (!controller.signal.aborted) setAlerts([]);
      } finally {
        if (!controller.signal.aborted) poll = window.setTimeout(refresh, 30_000);
      }
    }
    refresh();
    return () => {
      controller.abort();
      window.clearTimeout(poll);
    };
  }, []);

  if (!alerts.length) return null;
  return (
    <details className="rounded-lg border border-accent/40 bg-surface p-3" open>
      <summary className="cursor-pointer text-sm font-medium text-content">
        {alerts.length} retrieval {alerts.length === 1 ? "alert" : "alerts"}
      </summary>
      <ul className="mt-2 space-y-3">
        {alerts.map((alert) => (
          <li key={alert.kind + ":" + alert.actor_id} className="text-xs text-secondary">
            <p className="font-medium text-content">{alert.label}</p>
            <p>{alert.actor_email || "Unknown user"} ? {alert.count} events ? {new Date(alert.last_seen).toLocaleString()}</p>
            <p>{alert.next}</p>
            <p className="mt-1 break-all text-muted">Latest event {alert.event_ids[0]}</p>
          </li>
        ))}
      </ul>
      <Link className="mt-3 inline-block text-xs text-accent hover:underline" to="/app/admin?tab=audit">Open audit logs</Link>
    </details>
  );
}
