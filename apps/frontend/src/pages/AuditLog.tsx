import { useEffect, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";

interface AuditRow {
  id: string;
  created_at: string;
  org_id: string | null;
  workspace_id: string | null;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  status: string;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  metadata: unknown;
}

interface AuditPage {
  rows: AuditRow[];
  nextCursor: string | null;
}

const filterFields = [
  { name: "actor_id", label: "User ID", type: "text" },
  { name: "action", label: "Action", type: "text" },
  { name: "resource_type", label: "Resource type", type: "text" },
  { name: "resource_id", label: "Resource ID", type: "text" },
  { name: "from", label: "From (UTC)", type: "date" },
  { name: "to", label: "To (UTC)", type: "date" },
] as const;

function AuditTable({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Organization audit events</caption>
        <thead className="border-b border-line bg-subtle text-muted">
          <tr>
            {["Time", "User", "Action", "Resource", "Status"].map((label) => (
              <th key={label} scope="col" className="px-4 py-3 font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="whitespace-nowrap px-4 py-3">
                <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
              </td>
              <td className="px-4 py-3 wrap-anywhere">{row.actor_email || row.actor_id || "System"}</td>
              <td className="px-4 py-3">{row.action}</td>
              <td className="px-4 py-3 wrap-anywhere">{[row.resource_type, row.resource_id].filter(Boolean).join(" ? ") || "?"}</td>
              <td className="px-4 py-3">{row.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AuditLog() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [appliedFilters, setAppliedFilters] = useState(filters);

  useEffect(() => {
    if (filters === appliedFilters) return;
    const timer = window.setTimeout(() => {
      setRows([]);
      setNextCursor(null);
      setCursor(null);
      setError("");
      setLoading(true);
      setAppliedFilters(filters);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filters, appliedFilters]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: "25" });
    if (cursor) params.set("cursor", cursor);
    for (const [key, value] of Object.entries(appliedFilters)) {
      if (value.trim()) params.set(key, value.trim());
    }
    apiFetch("/admin/audit?" + params)
      .then((page: AuditPage) => {
        if (!active) return;
        setRows((previous) => cursor ? [...previous, ...page.rows] : page.rows);
        setNextCursor(page.nextCursor);
      })
      .catch((loadError: Error) => {
        if (active) setError(loadError.message || "Could not load the audit log.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [appliedFilters, cursor, retry]);

  return (
    <PageTransition className="page-stack max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight text-content">Audit log</h1>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-medium text-content">Filters</legend>
        {filterFields.map(({ name, label, type }) => (
          <label key={name} className="flex min-w-0 flex-col gap-1 text-sm text-muted">
            {label}
            <input
              className="form-control min-w-0"
              type={type}
              value={filters[name] || ""}
              onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}
            />
          </label>
        ))}
      </fieldset>
      <Card className="min-w-0 overflow-hidden">
        {rows.length > 0 && <AuditTable rows={rows} />}
        {!rows.length && !loading && !error && (
          <p className="p-4 text-sm text-muted">No audit events.</p>
        )}
        {loading && <p role="status" className="p-4 text-sm text-muted">Loading audit events?</p>}
        {error && (
          <div className="flex flex-wrap items-center gap-3 p-4">
            <p role="alert" className="text-sm text-danger">{error}</p>
            <Button type="button" variant="secondary" onClick={() => {
              setError("");
              setLoading(true);
              setRetry((value) => value + 1);
            }}>Retry</Button>
          </div>
        )}
        {nextCursor && !loading && !error && (
          <div className="p-4">
            <Button type="button" variant="secondary" onClick={() => {
              setLoading(true);
              setCursor(nextCursor);
            }}>Load older events</Button>
          </div>
        )}
      </Card>
    </PageTransition>
  );
}
