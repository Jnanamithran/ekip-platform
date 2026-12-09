import { useEffect, useRef, useState } from "react";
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

function AuditDetails({ row, onClose }: { row: AuditRow; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="audit-event-title"
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-lg overflow-y-auto border-l border-line bg-surface p-5 text-content backdrop:bg-black/50"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="audit-event-title" className="text-lg font-semibold">Audit event details</h2>
        <Button type="button" variant="secondary" autoFocus onClick={onClose}>Close</Button>
      </div>
      <dl className="mt-4 space-y-3 text-sm">
        {Object.entries(row).filter(([name]) => name !== "metadata").map(([name, value]) => (
          <div key={name}>
            <dt className="font-medium capitalize text-muted">{name.replaceAll("_", " ")}</dt>
            <dd className="mt-1 wrap-anywhere">{value == null ? "?" : String(value)}</dd>
          </div>
        ))}
        <div>
          <dt className="font-medium text-muted">Metadata</dt>
          <dd><pre className="mt-1 overflow-x-auto rounded bg-subtle p-3 text-xs">{JSON.stringify(row.metadata, null, 2) ?? "?"}</pre></dd>
        </div>
      </dl>
    </dialog>
  );
}

function AuditTable({ rows, onSelect }: { rows: AuditRow[]; onSelect: (row: AuditRow) => void }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Organization audit events</caption>
        <thead className="border-b border-line bg-subtle text-muted">
          <tr>
            {["Time", "User", "Action", "Resource", "Status", "Details"].map((label) => (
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
              <td className="px-4 py-3">
                <Button type="button" variant="secondary" onClick={() => onSelect(row)}>Details</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditTimeline({ rows, onSelect }: {
  rows: AuditRow[];
  onSelect: (row: AuditRow) => void;
}) {
  return (
    <ol aria-label="User activity, oldest first" className="space-y-4 p-4">
      {rows.slice().reverse().map((row) => (
        <li key={row.id} className="border-l-2 border-line pl-4">
          <time dateTime={row.created_at} className="block text-xs text-muted">
            {new Date(row.created_at).toLocaleString()}
          </time>
          <button type="button" onClick={() => onSelect(row)} className="mt-1 text-sm font-medium text-accent underline">
            {row.action}
          </button>
          <p className="text-sm text-muted wrap-anywhere">
            {[row.resource_type, row.resource_id, row.status].filter(Boolean).join(" ? ")}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function AuditLog() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [timeline, setTimeline] = useState(false);
  const [actors, setActors] = useState(new Map<string, string>());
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
        setActors((previous) => {
          const updated = new Map(previous);
          for (const row of page.rows) {
            if (row.actor_id) updated.set(row.actor_id, row.actor_email || row.actor_id);
          }
          return updated;
        });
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
              list={name === "actor_id" ? "audit-actors" : undefined}
              value={filters[name] || ""}
              onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}
            />
          </label>
        ))}
        <datalist id="audit-actors">
          {[...actors.entries()].map(([id, email]) => <option key={id} value={id}>{email}</option>)}
        </datalist>
      </fieldset>
      {appliedFilters.actor_id?.trim() && (
        <div>
          <Button type="button" variant="secondary" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
            User activity timeline
          </Button>
        </div>
      )}
      <Card className="min-w-0 overflow-hidden">
        {rows.length > 0 && (
          timeline && appliedFilters.actor_id?.trim()
            ? <AuditTimeline rows={rows} onSelect={setSelected} />
            : <AuditTable rows={rows} onSelect={setSelected} />
        )}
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
      {selected && <AuditDetails row={selected} onClose={() => setSelected(null)} />}
    </PageTransition>
  );
}
