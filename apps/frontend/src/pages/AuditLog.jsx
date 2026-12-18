import { useEffect, useState } from "react";
import { X } from "lucide-react";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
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
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
    <div
      className="fixed inset-0 z-50 flex justify-end bg-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-event-title"
        className="flex h-dvh w-full max-w-lg flex-col border-l border-line bg-surface text-content shadow-2xl"
      >
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line px-5">
          <h2 id="audit-event-title" className="font-display text-sm font-semibold">
            {auditActionLabel(row.action)}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-content"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <dl className="space-y-3 text-sm">
            {summary.map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs font-medium text-muted">{name}</dt>
                <dd className="mt-0.5 wrap-anywhere text-content">{value}</dd>
              </div>
            ))}
          </dl>

          <details className="mt-5 border-t border-line pt-4 text-sm">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-secondary hover:text-content">
              Technical details
            </summary>
            <dl className="mt-3 space-y-3">
              {technicalDetails
                .filter(([, value]) => value)
                .map(([name, value]) => (
                  <div key={name}>
                    <dt className="text-xs font-medium text-muted">{name}</dt>
                    <dd className="mt-0.5 font-mono text-xs wrap-anywhere text-content">{value}</dd>
                  </div>
                ))}
              {row.metadata != null && (
                <div>
                  <dt className="text-xs font-medium text-muted">Event data</dt>
                  <dd>
                    <pre className="mt-1 overflow-x-auto rounded-lg border border-line bg-rail p-3 font-mono text-xs">
                      {JSON.stringify(row.metadata, null, 2)}
                    </pre>
                  </dd>
                </div>
              )}
            </dl>
          </details>
        </div>
      </section>
    </div>
  );
}

function AuditTable({ rows, onSelect }) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <caption className="sr-only">Organization audit events</caption>
        <thead className="border-b border-line bg-rail text-[11px] uppercase tracking-wider text-muted">
          <tr>
            {["Time", "User", "Action", "Resource", "Status", ""].map((label, idx) => (
              <th key={idx} scope="col" className="px-4 py-2.5 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id} className="transition-colors hover:bg-subtle/60">
              <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-muted">
                <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
              </td>
              <td className="px-4 py-2.5 wrap-anywhere text-content">{auditActorLabel(row)}</td>
              <td className="px-4 py-2.5 font-medium text-content">{auditActionLabel(row.action)}</td>
              <td className="max-w-xs px-4 py-2.5 wrap-anywhere">
                {row.resource_label && (
                  <p className="line-clamp-2 font-medium text-content">{row.resource_label}</p>
                )}
                <p className="text-xs text-muted">{auditResourceTypeLabel(row.resource_type)}</p>
              </td>
              <td className="px-4 py-2.5">
                <Badge
                  tone={
                    row.status === "success"
                      ? "success"
                      : row.status === "failure"
                        ? "danger"
                        : "warning"
                  }
                >
                  {auditStatusLabel(row.status)}
                </Badge>
              </td>
              <td className="px-4 py-2.5 text-right">
                <Button type="button" variant="secondary" size="sm" onClick={() => onSelect(row)}>
                  Details
                </Button>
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
    <ol aria-label="User activity, oldest first" className="space-y-4 p-5">
      {rows
        .slice()
        .reverse()
        .map((row) => (
          <li key={row.id} className="border-l-2 border-line pl-4">
            <time dateTime={row.created_at} className="block font-mono text-[11px] text-muted">
              {new Date(row.created_at).toLocaleString()}
            </time>
            <button
              type="button"
              onClick={() => onSelect(row)}
              className="mt-1 text-sm font-medium text-accent hover:underline"
            >
              {auditActionLabel(row.action)}
            </button>
            <p className="text-xs text-secondary wrap-anywhere">
              {[
                auditActorLabel(row),
                row.resource_label || auditResourceTypeLabel(row.resource_type),
                auditStatusLabel(row.status),
              ].join(" · ")}
            </p>
          </li>
        ))}
    </ol>
  );
}

export default function AuditLog({ embedded = false }) {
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
    if (filters === appliedFilters) return undefined;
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
        setRows((previous) => (cursor ? [...previous, ...page.rows] : page.rows));
        setNextCursor(page.nextCursor);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || "Could not load the audit log.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appliedFilters, cursor, retry]);

  const hasUserFilter = Boolean(appliedFilters.actor?.trim());

  const content = (
    <div className="page-stack max-w-5xl">
      {!embedded && <h1 className="text-2xl font-semibold tracking-tight text-content">Audit log</h1>}

      <Card className="p-4">
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            Filters
          </legend>
          {filterFields.map(({ name, label, type, options, empty, placeholder, maxLength }) =>
            options ? (
              <Select
                key={name}
                label={label}
                value={filters[name] || ""}
                onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}
              >
                <option value="">{empty}</option>
                {options.map(([code, text]) => (
                  <option key={code} value={code}>
                    {text}
                  </option>
                ))}
              </Select>
            ) : (
              <label key={name} className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-secondary">
                {label}
                <input
                  className="form-control min-w-0"
                  type={type}
                  placeholder={placeholder}
                  maxLength={maxLength}
                  value={filters[name] || ""}
                  onChange={(event) => setFilters({ ...filters, [name]: event.target.value })}
                />
              </label>
            )
          )}
        </fieldset>
      </Card>

      {hasUserFilter && (
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={timeline}
            onClick={() => setTimeline(!timeline)}
          >
            {timeline ? "Show table view" : "User activity timeline"}
          </Button>
        </div>
      )}

      <Card className="min-w-0 overflow-hidden">
        {rows.length > 0 &&
          (timeline && hasUserFilter ? (
            <AuditTimeline rows={rows} onSelect={setSelected} />
          ) : (
            <AuditTable rows={rows} onSelect={setSelected} />
          ))}
        {!rows.length && !loading && !error && (
          <p className="p-5 text-sm text-muted">No audit events.</p>
        )}
        {loading && <p role="status" className="p-5 text-sm text-muted">Loading audit events…</p>}
        {error && (
          <div className="p-4">
            <StatusBanner
              tone="error"
              message={error}
              onRetry={() => {
                setError("");
                setLoading(true);
                setRetry((value) => value + 1);
              }}
            />
          </div>
        )}
        {nextCursor && !loading && !error && (
          <div className="border-t border-line p-4">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setLoading(true);
                setCursor(nextCursor);
              }}
            >
              Load older events
            </Button>
          </div>
        )}
      </Card>

      {selected && <AuditDetails row={selected} onClose={() => setSelected(null)} />}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
