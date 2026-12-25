import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Boxes, Cloud, FileText, FolderOpen, GitBranch, HardDrive, MessageSquare, Notebook, Plus, Search, Ticket } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch, getDepartments, getOrganizationRoles } from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

const atlassianSecrets = [["email", "Atlassian account email", "email"], ["api_token", "Scoped API token", "password"]];
const providers = {
  jira: { name: "Jira", description: "Issues from a Jira Cloud project", icon: Ticket,
    scope: [["cloud_id", "Atlassian Cloud ID"], ["project_key", "Project key"]], secrets: atlassianSecrets },
  confluence: { name: "Confluence", description: "Pages from a Confluence space", icon: BookOpen,
    scope: [["cloud_id", "Atlassian Cloud ID"], ["space_id", "Space ID"]], secrets: atlassianSecrets },
  notion: { name: "Notion", description: "Pages and subpages from a shared root", icon: Notebook,
    scope: [["page_id", "Page ID"]], secrets: [["token", "Integration token", "password"]] },
  slack: { name: "Slack", description: "Recent messages from one channel", icon: MessageSquare,
    scope: [["channel_id", "Channel ID"]], secrets: [["token", "Bot token", "password"]] },
  sharepoint: {
    name: "SharePoint", description: "Files from a document library", icon: FileText,
    scope: [["tenant_id", "Microsoft tenant ID"], ["client_id", "Application ID"], ["drive_id", "Document library drive ID"],
      ["folder_id", "Folder item ID (optional)", "text", true], ["download_host", "Microsoft file download host"]],
    secrets: [["client_secret", "Application client secret", "password"]],
  },
  dropbox: {
    name: "Dropbox", description: "Files from an app-accessible folder", icon: Boxes,
    scope: [["folder_path", "Folder path (blank for app root)", "text", true]],
    secrets: [["app_key", "App key"], ["app_secret", "App secret", "password"], ["refresh_token", "Refresh token", "password"]],
  },
  drive: { name: "Google Drive", description: "Import files or sync a Drive folder", icon: Cloud, to: "/app/integrations" },
  github: { name: "GitHub", description: "Supported files in a public repository", icon: GitBranch,
    scope: [["repository", "Repository (owner/repository)"], ["ref", "Branch or tag (optional)", "text", true]] },
  folder: { name: "Mounted folder", description: "Watch a folder on the EKIP server", icon: HardDrive,
    scope: [["directory", "Relative directory (blank for workspace root)", "text", true]] },
  upload: { name: "File upload", description: "Add files or folders from your device", icon: FolderOpen, to: "/app/upload?upload=1" },
};

const categories = [
  ["Cloud storage", ["drive", "sharepoint", "dropbox"]],
  ["Knowledge and communication", ["confluence", "notion", "slack"]],
  ["Issues and code", ["jira", "github"]],
  ["Local files", ["folder", "upload"]],
];

function fieldsInput(fields, prefix) {
  return fields.map(([name, label, type = "text", optional = false]) => (
    <Input key={name} id={prefix + "-" + name} name={name} label={label} type={type}
      autoComplete={type === "password" ? "new-password" : "off"} required={!optional}
      maxLength={type === "password" ? 4096 : 500} />
  ));
}

function values(form, fields) {
  return Object.fromEntries(fields.map(([name]) => [name, String(form.get(name) ?? "").trim()]));
}

function SourceForm({ kind, departments, roles, user, busy, error, blocked, submit, onSave }) {
  const [department, setDepartment] = useState(user.department_id || "");
  const [extraRoles, setExtraRoles] = useState([]);
  const provider = providers[kind];
  const departmentId = departments.some(({ id }) => id === department) ? department : departments[0]?.id || "";
  const eligible = hasPermission(user, "documents:manage_access")
    ? roles.filter((role) => role.id !== user.role_id && !role.scope_review_required &&
      (role.scope !== "department" || role.department_id === departmentId))
    : [];

  async function save(event) {
    event.preventDefault();
    if (busy || blocked || !departmentId) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const configuration = values(data, provider.scope);
    if (kind === "slack") configuration.message_limit = Number(data.get("message_limit"));
    const scope = provider.secrets ? {
      configuration,
      credentials: values(data, provider.secrets),
      publish_shared_copy: data.get("publish_shared_copy") === "on",
    } : Object.fromEntries(Object.entries(configuration).filter(([, value]) => value));
    const ok = await submit("/connectors", "POST", {
      kind, name: data.get("name"), ...scope,
      interval_secs: Number(data.get("interval_secs")), department_id: departmentId,
      role_ids: [user.role_id, ...eligible.filter(({ id }) => extraRoles.includes(id)).map(({ id }) => id)],
    });
    if (ok) onSave();
  }

  return (
    <form className="space-y-4" onSubmit={save}>
      <Input label="Source name" id="connector-name" name="name" maxLength={80} required />
      <div className="grid gap-3 sm:grid-cols-2">
        {fieldsInput(provider.scope, "source-scope")}
        {provider.secrets && fieldsInput(provider.secrets, "source-secret")}
        {kind === "slack" && (
          <Select label="Recent messages to sync" id="slack-message-limit" name="message_limit" defaultValue="15">
            <option value="15">15 messages</option>
            <option value="100">100 messages</option>
            <option value="500">500 messages</option>
          </Select>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Destination department" id="source-department" value={departmentId} onChange={(event) => {
          setDepartment(event.target.value);
          setExtraRoles([]);
        }} required>
          {!departments.length && <option value="">No available departments</option>}
          {departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </Select>
        <Select label="Sync frequency" id="source-frequency" name="interval_secs" defaultValue="300">
          <option value="300">Every 5 minutes</option>
          <option value="900">Every 15 minutes</option>
          <option value="3600">Every hour</option>
        </Select>
      </div>
      {eligible.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm text-secondary">Additional EKIP roles</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {eligible.map(({ id, name }) => <label key={id} className="flex items-center gap-1.5">
              <input type="checkbox" checked={extraRoles.includes(id)} onChange={(event) => {
                setExtraRoles((current) => event.target.checked ? [...current, id] : current.filter((role) => role !== id));
              }} />
              {name}
            </label>)}
          </div>
        </fieldset>
      )}
      {provider.secrets && <label className="flex items-start gap-2 text-sm text-secondary">
        <input className="mt-0.5" type="checkbox" name="publish_shared_copy" required />
        I’m authorized to publish these copies to the selected EKIP roles. EKIP controls access to the copies.
      </label>}
      {(blocked || error) && <StatusBanner tone="error" message={blocked || error} />}
      <Button type="submit" disabled={busy || !departmentId || Boolean(blocked)}>{busy ? "Saving…" : "Schedule sync"}</Button>
    </form>
  );
}

function ProviderCard({ provider, count, disabledReason, onSelect }) {
  const Icon = provider.icon;
  const opensPage = Boolean(provider.to);
  const ActionIcon = opensPage ? ArrowRight : Plus;
  const className = "group flex min-h-24 items-start gap-3 rounded-xl border border-line bg-surface p-4 text-left transition-colors " +
    (disabledReason ? "cursor-not-allowed" : "hover:border-control hover:bg-subtle");
  const content = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-rail text-content">
        <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-content">{provider.name}</span>
        <span className="mt-1 block text-xs leading-5 text-secondary">{provider.description}</span>
        {(disabledReason || count > 0) && (
          <span className="mt-1 block text-xs text-muted">{disabledReason || `${count} configured`}</span>
        )}
      </span>
      {!disabledReason && <ActionIcon size={16} className="mt-0.5 shrink-0 text-muted group-hover:text-content" aria-hidden="true" />}
    </>
  );
  if (opensPage && !disabledReason) {
    return <Link className={className} to={provider.to}>{content}</Link>;
  }
  return (
    <button type="button" className={className} disabled={Boolean(disabledReason)} onClick={onSelect}>
      {content}
    </button>
  );
}

function ConfiguredConnector({ source, offline, busy, onToggle, onSyncNow, onRotate, onDelete }) {
  const provider = providers[source.kind];
  const Icon = provider?.icon || FileText;
  const unavailable = offline && source.kind !== "folder";
  const syncing = source.enabled && !unavailable && new Date(source.lease_until) > new Date();
  const state = !source.enabled ? "Paused" : unavailable ? "Offline"
    : syncing ? "Syncing" : source.last_error ? "Needs attention" : "Scheduled";

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-rail">
            <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="break-words text-sm font-semibold text-content">{source.name}</h2>
            <p className="mt-1 text-xs text-secondary">{provider?.name || source.kind}</p>
          </div>
        </div>
        <Badge tone={state === "Needs attention" ? "warning" : "neutral"}>{state}</Badge>
      </div>
      <dl className="my-4 grid gap-3 border-t border-line pt-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted">Tracked files</dt>
          <dd className="mt-1">{source._count.files}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Last successful scan</dt>
          <dd className="mt-1">{source.last_success ? new Date(source.last_success).toLocaleString() : "Pending"}</dd>
        </div>
        {source.enabled && !unavailable && source.next_sync_at && (
          <div>
            <dt className="text-xs text-muted">Next scan</dt>
            <dd className="mt-1">{new Date(source.next_sync_at).toLocaleString()}</dd>
          </div>
        )}
      </dl>
      {source.last_error && <p className="mb-3 break-words text-sm text-danger">{source.last_error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={busy || unavailable || !onSyncNow} onClick={onSyncNow}>
          Sync now
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy || unavailable} onClick={onToggle}>
          {source.enabled ? "Pause" : "Resume"}
        </Button>
        {source.can_rotate && provider?.secrets && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onRotate}>Replace credentials</Button>
        )}
        <Button type="button" size="sm" variant="danger" disabled={busy} onClick={onDelete}>Delete connector</Button>
      </div>
    </Card>
  );
}

export default function SourceConnectors() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const configured = params.get("view") === "configured";
  const [query, setQuery] = useState("");
  const [report, setReport] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [setupError, setSetupError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(null);
  const [rotate, setRotate] = useState(null);
  const latestReport = useRef(0);
  const canUpload = hasPermission(user, "documents:upload");
  const canCreate = canUpload && hasPermission(user, "documents:delete");
  const canOpenDrive = ["drive:connect", "drive:import"].some((permission) => hasPermission(user, permission));

  const refresh = useCallback((isActive) => {
    const read = ++latestReport.current;
    return apiFetch("/connectors").then((data) => {
      if (isActive && !isActive()) return;
      if (read !== latestReport.current) return;
      setReport(data);
      setLoadError("");
    }).catch((failure) => {
      if ((!isActive || isActive()) && read === latestReport.current) setLoadError(failure.message);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const isActive = () => active;
    refresh(isActive);
    const timer = setInterval(() => refresh(isActive), 20000);
    return () => { active = false; clearInterval(timer); };
  }, [refresh]);

  useEffect(() => {
    if (!canCreate) return;
    let active = true;
    getDepartments().then((data) => { if (active) setDepartments(data.departments ?? []); })
      .catch((failure) => { if (active) setSetupError(failure.message); });
    getOrganizationRoles().then((data) => { if (active) setRoles(data.roles ?? []); })
      .catch((failure) => { if (active) setSetupError(failure.message); });
    return () => { active = false; };
  }, [canCreate]);

  async function submit(path, method, body) {
    setBusy(true);
    setActionError("");
    try {
      await apiFetch(path, { method, body: JSON.stringify(body) });
      await refresh();
      return true;
    } catch (failure) {
      setActionError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function disabledReason(kind) {
    if (kind === "upload") return canUpload ? "" : "Upload permission required";
    if (kind === "drive" && !canOpenDrive) return "Drive permission required";
    if (!providers[kind].to && !canCreate) return "Upload and delete permissions required";
    if (!report) return loadError ? "Connector availability could not load" : "Checking availability";
    if (report.offline && kind !== "folder") return "Unavailable in offline mode";
    return "";
  }

  const sources = report?.sources ?? [];
  const needle = query.trim().toLowerCase();
  const matches = (...fields) => fields.join(" ").toLowerCase().includes(needle);
  const groups = categories.map(([name, kinds]) => [
    name, kinds.filter((kind) => matches(name, providers[kind].name, providers[kind].description)),
  ]).filter(([, kinds]) => kinds.length > 0);
  const shown = sources.filter((source) => matches(source.name, providers[source.kind]?.name || source.kind));
  const connectorPath = (source) => "/connectors/" + encodeURIComponent(source.id);
  const viewClass = (active) => "inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium " +
    (active ? "bg-subtle text-content" : "text-secondary hover:bg-subtle");
  async function removeConnector(source) {
    const message = `Delete "${source.name}"? Future syncs and its stored connector credentials will be removed. Existing document copies will be retained. Drive copies will be hidden because their source permissions can no longer be refreshed.`;
    if (!window.confirm(message)) return;
    if (await submit(connectorPath(source), "DELETE", {})) {
      setNotice(`${source.name} connector deleted; synced documents were retained.`);
    }
  }

  return (
    <section className="page-stack max-w-6xl" aria-labelledby="connector-heading">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <h1 id="connector-heading" className="text-2xl font-semibold tracking-tight text-content">Source Connectors</h1>
        <nav aria-label="Connector views" className="inline-flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1">
          <Link to="/app/source-connectors" aria-current={!configured ? "page" : undefined} className={viewClass(!configured)}>
            Catalog
          </Link>
          <Link to="?view=configured" aria-current={configured ? "page" : undefined} className={viewClass(configured)}>
            Configured {report && <span className="text-xs tabular-nums text-muted">{sources.length}</span>}
          </Link>
        </nav>
      </header>

      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" size={16} aria-hidden="true" />
        <input type="search" aria-label={configured ? "Search configured connectors" : "Search connector catalog"}
          placeholder="Search connectors" className="form-control w-full pl-9" value={query}
          onChange={(event) => setQuery(event.target.value)} />
      </div>

      {loadError && <StatusBanner tone="error" message={loadError} onRetry={() => refresh()} />}
      {actionError && !setup && !rotate && <StatusBanner tone="error" message={actionError} onDismiss={() => setActionError("")} />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}
      {report?.offline && <StatusBanner tone="info" message="Online connectors are unavailable in offline mode." />}

      {!configured ? (
        <div className="space-y-7">
          {groups.map(([name, kinds]) => (
            <section key={name}>
              <h2 className="mb-3 text-sm font-semibold text-content">{name}</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {kinds.map((kind) => (
                  <ProviderCard key={kind} provider={providers[kind]} disabledReason={disabledReason(kind)}
                    count={sources.filter((source) => source.kind === kind).length}
                    onSelect={() => { setActionError(""); setSetup(kind); }} />
                ))}
              </div>
            </section>
          ))}
          {!groups.length && <p className="rounded-xl border border-dashed border-line p-5 text-sm text-muted" role="status">
            No connector providers match your search.
          </p>}
        </div>
      ) : (
        <div className="space-y-3">
          {!report && !loadError && <p className="text-sm text-muted" role="status">Loading configured connectors…</p>}
          {report && !shown.length && (
            <Card className="space-y-3 p-5">
              <p className="text-sm text-secondary">{needle ? "No configured connectors match your search." : "No connectors configured yet."}</p>
              <Link className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-content hover:underline"
                to="/app/source-connectors" onClick={() => setQuery("")}>Browse the catalog <ArrowRight size={16} aria-hidden="true" /></Link>
            </Card>
          )}
          {shown.map((source) => (
            <ConfiguredConnector key={source.id} source={source} offline={report.offline} busy={busy}
              onToggle={() => submit(connectorPath(source), "PATCH", { enabled: !source.enabled })}
              onSyncNow={async () => {
                if (await submit(connectorPath(source), "PATCH", { enabled: true })) {
                  setNotice(`${source.name} sync queued.`);
                }
              }}
              onRotate={() => { setActionError(""); setRotate(source); }}
              onDelete={() => removeConnector(source)} />
          ))}
          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="text-sm font-semibold text-content">Latest fetched documents</h2>
              <p className="mt-1 text-xs text-secondary">
                See newly synced and auto-fetched files, indexing progress, and Google Drive sync status.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/app/integrations" className="inline-flex min-h-9 items-center rounded-md border border-line px-3 text-sm text-content hover:bg-subtle">
                Google Drive sync
              </Link>
              <Link to="/app/upload" className="inline-flex min-h-9 items-center rounded-md border border-line px-3 text-sm text-content hover:bg-subtle">
                View documents
              </Link>
            </div>
          </Card>
        </div>
      )}

      {setup && (
        <Modal title={`Add ${providers[setup].name}`} className="max-w-2xl" busy={busy}
          onClose={() => { setSetup(null); setActionError(""); }}>
          <SourceForm kind={setup} departments={departments} roles={roles} user={user} busy={busy}
            error={actionError} blocked={disabledReason(setup) || setupError} submit={submit} onSave={() => {
              setSetup(null);
              setQuery("");
              setNotice("Connector scheduled.");
              setParams({ view: "configured" });
            }} />
        </Modal>
      )}
      {rotate && (
        <Modal title={`Replace credentials for ${rotate.name}`} busy={busy}
          onClose={() => { setRotate(null); setActionError(""); }}>
          <form className="space-y-3" onSubmit={async (event) => {
            event.preventDefault();
            const secrets = providers[rotate.kind].secrets;
            if (await submit(connectorPath(rotate) + "/credentials", "PUT", { credentials: values(new FormData(event.currentTarget), secrets) })) {
              setRotate(null);
              setNotice("Credentials updated. The connector will retry on its next scan.");
            }
          }}>
            {fieldsInput(providers[rotate.kind].secrets, "rotate-" + rotate.id)}
            {actionError && <StatusBanner tone="error" message={actionError} />}
            <Button type="submit" disabled={busy}>{busy ? "Saving?" : "Save credentials"}</Button>
          </form>
        </Modal>
      )}
    </section>
  );
}
