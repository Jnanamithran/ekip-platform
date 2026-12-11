import { useEffect, useRef, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";
import {
  auditActions,
  auditActionLabel,
  auditActorLabel,
  auditClientLabel,
  auditResourceTypes,
  auditResourceTypeLabel,
  auditStatusLabel,
} from "../lib/auditPresentation";

const filterFields = [
  { name: "actor", label: "User", type: "search", placeholder: "Email or username", maxLength: 254 },
  { name: "action", label: "Action", options: auditActions, empty: "All actions" },
  { name: "resource_type", label: "Resource type", options: auditResourceTypes, empty: "All resource types" },
  { name: "from", label: "From (UTC)", type: "date" },
  { name: "to", label: "To (UTC)", type: "date" },
];

function AuditDetails({ row, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const summary = [
    ["Performed by", auditActorLabel(row)],
    ["Time", new Date(row.created_at).toLocaleString()],
    ["Outcome", auditStatusLabel(row.status)],
    ["Resource type", auditResourceTypeLabel(row.resource_type)],
    ["Resource name", row.resource_label || (row.resource_id ? "Unavailable" : "—")],
    ["Browser and device", auditClientLabel(row.user_agent)],
  ];
  const technicalDetails = [
    ["Event reference", row.id],
    ["Action code", row.action],
    ["User reference", row.actor_id],
    ["Resource reference", row.resource_id],
    ["Organization reference", row.org_id],
    ["Workspace reference", row.workspace_id],
    ["Request reference", row.request_id],
    ["IP address", row.ip],
    ["Full user agent", row.user_agent],
  ];

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="audit-event-title"
      className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-lg overflow-y-auto border-l border-line bg-surface p-5 text-content backdrop:bg-black/50"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="audit-event-title" className="text-lg font-semibold">{auditActionLabel(row.action)}</h2>
        <Button type="button" variant="secondary" autoFocus onClick={onClose}>Close</Button>
      </div>
      <dl className="mt-4 space-y-3 text-sm">
        {summary.map(([name, value]) => (
          <div key={name}>
            <dt className="font-medium text-muted">{name}</dt>
            <dd className="mt-1 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-5 border-t border-line pt-4 text-sm">
        <summary className="cursor-pointer font-medium text-content">Technical details</summary>
        <dl className="mt-3 space-y-3">
          {technicalDetails.filter(([, value]) => value).map(([name, value]) => (
            <div key={name}>
              <dt className="font-medium text-muted">{name}</dt>
              <dd className="mt-1 wrap-anywhere">{value}</dd>
            </div>
          ))}
          {row.metadata != null && (
            <div>
              <dt className="font-medium text-muted">Event data</dt>
              <dd><pre className="mt-1 overflow-x-auto rounded bg-subtle p-3 text-xs">{JSON.stringify(row.metadata, null, 2)}</pre></dd>
            </div>
          )}
        </dl>
      </details>
    </dialog>
  );
}

function AuditTable({ rows, onSelect }) {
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
              <td className="px-4 py-3 wrap-anywhere">{auditActorLabel(row)}</td>
              <td className="px-4 py-3">{auditActionLabel(row.action)}</td>
              <td className="max-w-xs px-4 py-3 wrap-anywhere">
                {row.resource_label && <p className="line-clamp-2 font-medium">{row.resource_label}</p>}
                <p className="text-muted">{auditResourceTypeLabel(row.resource_type)}</p>
              </td>
              <td className="px-4 py-3">{auditStatusLabel(row.status)}</td>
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

function AuditTimeline({ rows, onSelect }) {
  return (
    <ol aria-label="User activity, oldest first" className="space-y-4 p-4">
      {rows.slice().reverse().map((row) => (
        <li key={row.id} className="border-l-2 border-line pl-4">
          <time dateTime={row.created_at} className="block text-xs text-muted">
            {new Date(row.created_at).toLocaleString()}
          </time>
          <button type="button" onClick={() => onSelect(row)} className="mt-1 text-sm font-medium text-accent underline">
            {auditActionLabel(row.action)}
          </button>
          <p className="text-sm text-muted wrap-anywhere">
            {[auditActorLabel(row), row.resource_label || auditResourceTypeLabel(row.resource_type), auditStatusLabel(row.status)].join(" · ")}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function AuditLog() {
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [filters, setFilters] = useState({});
  const [timeline, setTimeline] = useState(false);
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
      .then((page) => {
        if (!active) return;
        setRows((previous) => cursor ? [...previous, ...page.rows] : page.rows);
        setNextCursor(page.nextCursor);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || "Could not load the audit log.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [appliedFilters, cursor, retry]);

  const hasUserFilter = Boolean(appliedFilters.actor?.trim());

  return (
    <PageTransition className="page-stack max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight text-content">Audit log</h1>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-medium text-content">Filters</legend>
        {filterFields.map(({ name, label, type, options, empty, placeholder, maxLength }) => {
          const props = {
            className: "form-control min-w-0",
            value: filters[name] || "",
            onChange: (event) => setFilters({ ...filters, [name]: event.target.value }),
          };
          return (
            <label key={name} className="flex min-w-0 flex-col gap-1 text-sm text-muted">
              {label}
              {options ? (
                <select {...props}>
                  <option value="">{empty}</option>
                  {options.map(([code, text]) => <option key={code} value={code}>{text}</option>)}
                </select>
              ) : (
                <input {...props} type={type} placeholder={placeholder} maxLength={maxLength} />
              )}
            </label>
          );
        })}
      </fieldset>
      {hasUserFilter && (
        <div>
          <Button type="button" variant="secondary" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>
            User activity timeline
          </Button>
        </div>
      )}
      <Card className="min-w-0 overflow-hidden">
        {rows.length > 0 && (
          timeline && hasUserFilter
            ? <AuditTimeline rows={rows} onSelect={setSelected} />
            : <AuditTable rows={rows} onSelect={setSelected} />
        )}
        {!rows.length && !loading && !error && (
          <p className="p-4 text-sm text-muted">No audit events.</p>
        )}
        {loading && <p role="status" className="p-4 text-sm text-muted">Loading audit events…</p>}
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
