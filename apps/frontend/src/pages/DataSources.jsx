import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Database, HardDrive, Pencil, Plus, Shield, Trash2 } from "lucide-react";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import { apiFetch } from "../lib/apiClient";

const blank = { name: "", host: "", port: "5432", database: "", user: "", password: "" };
const policyModes = [
  ["DEDICATED_SOURCE", "Dedicated source"],
  ["MAPPED_ROW_POLICY", "Shared source with mapped row policies"],
  ["NATIVE_RESTRICTED_SOURCE", "Database-native restricted source"],
];
const fields = [
  { name: "name", label: "Display name", type: "text", placeholder: "e.g. Production Analytics" },
  { name: "host", label: "Host", type: "text", placeholder: "db.company.internal" },
  { name: "port", label: "Port", type: "number", placeholder: "5432" },
  { name: "database", label: "Database", type: "text", placeholder: "analytics" },
  { name: "user", label: "Database user", type: "text", placeholder: "ekip_readonly" },
  { name: "password", label: "Database password", type: "password", placeholder: "••••••••" },
];

export default function DataSources() {
  const { user } = useAuth();
  const canIntegrations =
    hasPermission(user, "drive:connect") || hasPermission(user, "drive:import");

  const [sources, setSources] = useState([]);
  const [form, setForm] = useState(blank);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [sourceToEdit, setSourceToEdit] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", password: "" });
  const [editError, setEditError] = useState("");
  const [tests, setTests] = useState({});
  const [deletingId, setDeletingId] = useState("");
  const [deleteError, setDeleteError] = useState(null);
  const [editingId, setEditingId] = useState("");
  const [policy, setPolicy] = useState(null);
  const [policyMode, setPolicyMode] = useState("DEDICATED_SOURCE");
  const [grantDraft, setGrantDraft] = useState([]);
  const [rowPolicyDraft, setRowPolicyDraft] = useState([]);
  const [rowPolicyEntry, setRowPolicyEntry] = useState(null);
  const [policyError, setPolicyError] = useState("");
  const [policyBusy, setPolicyBusy] = useState(false);

  const loadSources = useCallback(() => {
    setLoading(true);
    setLoadError("");
    let active = true;
    apiFetch("/admin/data-sources")
      .then(({ data_sources }) => {
        if (active) setSources(data_sources);
      })
      .catch((error) => {
        if (active) setLoadError(error.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => loadSources(), [loadSources]);

  async function addSource(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const { data_source } = await apiFetch("/admin/data-sources", {
        method: "POST",
        body: JSON.stringify({ ...form, port: Number(form.port) }),
      });
      setForm(blank);
      setSources((current) => [...current, data_source].sort((a, b) => a.name.localeCompare(b.name)));
      setFormOpen(false);
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  }

  function closeEditSource() {
    setSourceToEdit(null);
    setEditForm({ name: "", password: "" });
    setEditError("");
  }

  async function updateSource(event) {
    event.preventDefault();
    if (saving || !sourceToEdit) return;
    setSaving(true);
    setEditError("");
    const body = { name: editForm.name };
    if (editForm.password) body.password = editForm.password;
    try {
      const { data_source } = await apiFetch(
        "/admin/data-sources/" + encodeURIComponent(sourceToEdit.id),
        { method: "PATCH", body: JSON.stringify(body) }
      );
      setSources((current) => current
        .map((source) => source.id === data_source.id ? data_source : source)
        .sort((a, b) => a.name.localeCompare(b.name)));
      setTests((current) => {
        const next = { ...current };
        delete next[data_source.id];
        return next;
      });
      closeEditSource();
    } catch (error) {
      setEditError(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function testConnection(source) {
    setTests((current) => ({ ...current, [source.id]: { pending: true } }));
    try {
      await apiFetch("/admin/data-sources/" + encodeURIComponent(source.id) + "/test-connection", {
        method: "POST",
      });
      await apiFetch("/admin/data-sources/" + encodeURIComponent(source.id) + "/schema/refresh", {
        method: "POST",
      });
      setTests((current) => ({ ...current, [source.id]: { passed: true } }));
    } catch (error) {
      setTests((current) => ({ ...current, [source.id]: { error: error.message } }));
    }
  }

  function closePolicy() {
    setEditingId("");
    setPolicy(null);
    setPolicyError("");
  }

  async function deleteSource(source) {
    const connection = `${source.user}@${source.host}:${source.port}/${source.database}`;
    if (
      !window.confirm(
        `Delete "${source.name}" (${connection}) from EKIP? ` +
          "This removes the saved connection and its access rules. Your PostgreSQL database will stay intact."
      )
    ) {
      return;
    }

    setDeletingId(source.id);
    setDeleteError(null);
    try {
      await apiFetch("/admin/data-sources/" + encodeURIComponent(source.id), { method: "DELETE" });
      setSources((current) => current.filter(({ id }) => id !== source.id));
      setTests((current) => {
        const next = { ...current };
        delete next[source.id];
        return next;
      });
      if (editingId === source.id) closePolicy();
    } catch (error) {
      setDeleteError({ id: source.id, message: error.message });
    } finally {
      setDeletingId("");
    }
  }

  async function configurePolicy(source) {
    if (editingId === source.id) {
      closePolicy();
      return;
    }
    setPolicyBusy(true);
    setPolicyError("");
    try {
      const current = await apiFetch(
        "/admin/data-sources/" + encodeURIComponent(source.id) + "/policy"
      );
      if (!current.schema?.tables?.length) {
        throw new Error("Verify the connection first to discover schemas, tables, and views.");
      }
      setEditingId(source.id);
      setPolicy(current);
      const currentMode = current.authorization_mode;
      setPolicyMode(
        currentMode === "LEGACY_TENANT_COLUMNS" ||
          policyModes.some(([value]) => value === currentMode)
          ? currentMode
          : "DEDICATED_SOURCE"
      );
      setGrantDraft(
        (current.table_grants || []).map((grant) => ({
          role_id: grant.role_id,
          schema_name: grant.schema_name,
          table_name: grant.table_name,
          columns: grant.all_columns
            ? null
            : grant.columns.map(({ column_name }) => column_name),
        }))
      );
      setRowPolicyDraft(current.row_policies || []);
      setRowPolicyEntry({
        schema_name: current.schema.tables[0].schema || "public",
        table_name: current.schema.tables[0].name,
        column_name: "",
        scope_type: "organization",
        scope_id: current.scope_context.organization_id,
        external_value: "",
      });
    } catch (error) {
      setPolicyError(error.message);
    } finally {
      setPolicyBusy(false);
    }
  }

  function updateGrant(roleId, table, update) {
    const schemaName = table.schema || "public";
    setGrantDraft((current) => {
      const index = current.findIndex(
        (grant) =>
          grant.role_id === roleId &&
          grant.schema_name === schemaName &&
          grant.table_name === table.name
      );
      if (index < 0) {
        return [
          ...current,
          {
            role_id: roleId,
            schema_name: schemaName,
            table_name: table.name,
            columns: [],
          },
        ];
      }
      const next = [...current];
      const updated = update(next[index]);
      if (updated === null) next.splice(index, 1);
      else next[index] = updated;
      return next;
    });
  }

  function addRowPolicy() {
    if (!rowPolicyEntry?.column_name || !rowPolicyEntry.external_value) {
      setPolicyError("Choose a column and provide its external value.");
      return;
    }
    setRowPolicyDraft((current) => [...current, rowPolicyEntry]);
    setRowPolicyEntry((current) => ({ ...current, external_value: "" }));
    setPolicyError("");
  }

  async function savePolicy() {
    if (!policy) return;
    setPolicyBusy(true);
    setPolicyError("");
    try {
      const response = await apiFetch(
        "/admin/data-sources/" + encodeURIComponent(policy.id) + "/policy",
        {
          method: "PUT",
          body: JSON.stringify({
            authorization_mode: policyMode,
            table_grants: grantDraft,
            row_policies: policyMode === "MAPPED_ROW_POLICY" ? rowPolicyDraft : [],
          }),
        }
      );
      setPolicy((current) => ({
        ...current,
        authorization_mode: response.authorization_mode,
        is_active: false,
        table_grants: grantDraft.map((grant) => ({
          ...grant,
          all_columns: grant.columns === null,
          columns:
            grant.columns === null
              ? []
              : grant.columns.map((column_name) => ({ column_name })),
        })),
        row_policies: rowPolicyDraft,
      }));
      setSources((current) =>
        current.map((source) =>
          source.id === policy.id
            ? { ...source, authorization_mode: response.authorization_mode, is_active: false }
            : source
        )
      );
    } catch (error) {
      setPolicyError(error.message);
    } finally {
      setPolicyBusy(false);
    }
  }

  async function setSourceActive(active) {
    if (!policy) return;
    setPolicyBusy(true);
    setPolicyError("");
    try {
      await apiFetch(
        "/admin/data-sources/" +
          encodeURIComponent(policy.id) +
          (active ? "/activate" : "/deactivate"),
        { method: "POST" }
      );
      setPolicy((current) => ({ ...current, is_active: active }));
      setSources((current) =>
        current.map((source) =>
          source.id === policy.id ? { ...source, is_active: active } : source
        )
      );
    } catch (error) {
      setPolicyError(error.message);
    } finally {
      setPolicyBusy(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Data Sources</h1>
          <p className="text-sm text-secondary">
            Connect PostgreSQL databases and configure role-scoped table and row-level access policies.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canIntegrations && (
            <Link
              to="/app/integrations"
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-content transition-colors hover:border-control hover:bg-subtle"
            >
              <HardDrive className="size-3.5 text-secondary" strokeWidth={1.75} aria-hidden="true" />
              Google Drive integration
              <ChevronRight className="size-3.5 text-muted" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
          <Button type="button" onClick={() => { setSaveError(""); setFormOpen(true); }}>
            <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
            Add data source
          </Button>
        </div>
      </div>

      {formOpen && (
      <Modal title="Add a PostgreSQL data source" className="max-w-2xl" busy={saving} onClose={() => setFormOpen(false)}>
        <div className="mb-4 flex items-center gap-2 text-xs text-secondary">
          <Database className="size-4" strokeWidth={1.75} aria-hidden="true" />
          Connection details are stored securely and can be tested after saving.
        </div>
        <form onSubmit={addSource} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(({ name, label, type, placeholder }) => (
              <label key={name} className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-secondary">
                {label}
                <input
                  className="form-control min-w-0"
                  type={type}
                  required
                  placeholder={placeholder}
                  min={type === "number" ? 1 : undefined}
                  max={type === "number" ? 65535 : undefined}
                  autoComplete={type === "password" ? "new-password" : "off"}
                  value={form[name]}
                  onChange={(event) => setForm({ ...form, [name]: event.target.value })}
                />
              </label>
            ))}
          </div>
          {saveError && (
            <StatusBanner tone="error" message={saveError} onDismiss={() => setSaveError("")} />
          )}
          <Button type="submit" disabled={saving || loading}>
            {saving ? "Saving…" : "Add data source"}
          </Button>
        </form>
      </Modal>
      )}

      {sourceToEdit && (
        <Modal title="Edit data source" className="max-w-2xl" busy={saving} onClose={closeEditSource}>
          <p className="mb-4 text-xs text-secondary">
            The saved password is never displayed. Leave the password blank to keep it unchanged.
          </p>
          <form onSubmit={updateSource} className="space-y-4">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              Display name
              <input
                className="form-control min-w-0"
                type="text"
                required
                autoComplete="off"
                value={editForm.name}
                onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              New database password
              <input
                className="form-control min-w-0"
                type="password"
                autoComplete="new-password"
                value={editForm.password}
                onChange={(event) => setEditForm({ ...editForm, password: event.target.value })}
              />
            </label>
            {editError && (
              <StatusBanner tone="error" message={editError} onDismiss={() => setEditError("")} />
            )}
            <Button type="submit" disabled={saving || loading}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </form>
        </Modal>
      )}

      <section aria-label="Saved data sources" className="space-y-3">
        {loading && <p role="status" className="text-sm text-muted">Loading data sources…</p>}
        {loadError && (
          <StatusBanner
            tone="error"
            title="Could not load data sources"
            message={loadError}
            onRetry={loadSources}
          />
        )}
        {!loading && !loadError && !sources.length && (
          <Card className="p-5 text-sm text-muted">No PostgreSQL data sources connected yet.</Card>
        )}
        {sources.map((source) => (
          <Card key={source.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold wrap-anywhere text-content">{source.name}</h2>
                <Badge tone={source.is_active ? "success" : "neutral"}>
                  {source.is_active ? "Active" : "Inactive"}
                </Badge>
                <Badge tone="neutral">
                  {source.authorization_mode || "UNCONFIGURED"}
                </Badge>
              </div>
              <p className="font-mono text-xs text-muted wrap-anywhere">
                {source.user}@{source.host}:{source.port} · {source.database}
              </p>
              {tests[source.id]?.passed && (
                <StatusBanner tone="success" message="Connection verified & schema refreshed." className="mt-2" />
              )}
              {tests[source.id]?.error && (
                <StatusBanner tone="error" message={tests[source.id].error} className="mt-2" />
              )}
              {deleteError?.id === source.id && (
                <StatusBanner tone="error" message={deleteError.message} className="mt-2" />
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={Boolean(deletingId) || policyBusy || tests[source.id]?.pending}
                onClick={() => {
                  setEditError("");
                  setEditForm({ name: source.name, password: "" });
                  setSourceToEdit(source);
                }}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                Edit
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={tests[source.id]?.pending || deletingId === source.id}
                onClick={() => testConnection(source)}
              >
                {tests[source.id]?.pending ? "Verifying…" : "Verify & discover schema"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={policyBusy || Boolean(deletingId)}
                onClick={() => configurePolicy(source)}
              >
                <Shield className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                {editingId === source.id ? "Close policy" : "Configure access"}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={Boolean(deletingId) || policyBusy || tests[source.id]?.pending}
                onClick={() => deleteSource(source)}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                {deletingId === source.id ? "Deleting…" : "Delete"}
              </Button>
            </div>

            {editingId === source.id && policy && (
              <section
                className="mt-2 basis-full space-y-5 border-t border-line pt-4"
                aria-label="Data source policy"
              >
                <div>
                  <Select
                    label="Authorization mode"
                    value={policyMode}
                    disabled={policyBusy}
                    onChange={(event) => setPolicyMode(event.target.value)}
                    wrapperClassName="max-w-xl"
                  >
                    {policyModes.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                    {policyMode === "LEGACY_TENANT_COLUMNS" && (
                      <option value="LEGACY_TENANT_COLUMNS">Legacy EKIP tenant columns</option>
                    )}
                  </Select>
                  <p className="mt-1.5 max-w-3xl text-xs text-muted">
                    Dedicated sources authorize only EKIP-approved resources. Mapped sources require an organization
                    mapping for each queried table. Native mode accepts only approved views or row-level-secured tables.
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-content">Table and column permissions</h3>
                  <p className="mb-3 text-xs text-muted">
                    No table or column is granted by default. Select each role and the exact columns it may query.
                  </p>
                  <div className="space-y-2">
                    {policy.schema.tables.map((table) => {
                      const schemaName = table.schema || "public";
                      return (
                        <details
                          key={`${schemaName}.${table.name}`}
                          className="rounded-lg border border-line bg-rail p-3"
                        >
                          <summary className="cursor-pointer font-mono text-xs font-medium text-content">
                            {schemaName}.{table.name}
                            {table.relation_type && (
                              <span className="ml-2 font-sans text-xs font-normal text-muted">
                                {table.relation_type}{table.row_security ? " · RLS" : ""}
                              </span>
                            )}
                          </summary>
                          <div className="mt-3 space-y-2.5">
                            {policy.available_roles.map((role) => {
                              const grant = grantDraft.find(
                                (entry) =>
                                  entry.role_id === role.id &&
                                  entry.schema_name === schemaName &&
                                  entry.table_name === table.name
                              );
                              return (
                                <div key={role.id} className="rounded-lg border border-line bg-surface p-3">
                                  <Checkbox
                                    checked={Boolean(grant)}
                                    onChange={(event) =>
                                      updateGrant(role.id, table, (current) =>
                                        event.target.checked ? current : null
                                      )
                                    }
                                    label={`${role.name}${role.scope === "department" ? " · department role" : ""}`}
                                  />
                                  {grant && (
                                    <div className="mt-2.5 ml-6 space-y-1.5 border-l border-line pl-3">
                                      <Checkbox
                                        checked={grant.columns === null}
                                        onChange={(event) =>
                                          updateGrant(role.id, table, (current) => ({
                                            ...current,
                                            columns: event.target.checked ? null : [],
                                          }))
                                        }
                                        label="Allow all columns"
                                      />
                                      {grant.columns !== null &&
                                        table.columns.map((column) => (
                                          <div key={column.name} className="flex items-center gap-2">
                                            <Checkbox
                                              checked={grant.columns.includes(column.name)}
                                              onChange={(event) =>
                                                updateGrant(role.id, table, (current) => ({
                                                  ...current,
                                                  columns: event.target.checked
                                                    ? [...current.columns, column.name]
                                                    : current.columns.filter((name) => name !== column.name),
                                                }))
                                              }
                                              label={column.name}
                                            />
                                            <span className="font-mono text-[11px] text-muted">
                                              {column.data_type}
                                            </span>
                                          </div>
                                        ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </div>

                {policyMode === "MAPPED_ROW_POLICY" && (
                  <div className="space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-content">Mapped row policies</h3>
                      <p className="mt-0.5 text-xs text-muted">
                        Map existing company columns to EKIP organization, workspace, department, or role identifiers.
                      </p>
                    </div>
                    {rowPolicyEntry && (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <Select
                          aria-label="Row policy table"
                          value={`${rowPolicyEntry.schema_name}\u0000${rowPolicyEntry.table_name}`}
                          onChange={(event) => {
                            const [schema_name, table_name] = event.target.value.split("\u0000");
                            setRowPolicyEntry({ ...rowPolicyEntry, schema_name, table_name, column_name: "" });
                          }}
                        >
                          {policy.schema.tables.map((table) => (
                            <option
                              key={`${table.schema || "public"}.${table.name}`}
                              value={`${table.schema || "public"}\u0000${table.name}`}
                            >
                              {table.schema || "public"}.{table.name}
                            </option>
                          ))}
                        </Select>
                        <Select
                          aria-label="Company row policy column"
                          value={rowPolicyEntry.column_name}
                          onChange={(event) =>
                            setRowPolicyEntry({ ...rowPolicyEntry, column_name: event.target.value })
                          }
                        >
                          <option value="">Select company column</option>
                          {(
                            policy.schema.tables.find(
                              (table) =>
                                (table.schema || "public") === rowPolicyEntry.schema_name &&
                                table.name === rowPolicyEntry.table_name
                            )?.columns || []
                          ).map((column) => (
                            <option key={column.name} value={column.name}>{column.name}</option>
                          ))}
                        </Select>
                        <Select
                          aria-label="EKIP authorization scope"
                          value={rowPolicyEntry.scope_type}
                          onChange={(event) => {
                            const scope_type = event.target.value;
                            const scope_id =
                              scope_type === "organization"
                                ? policy.scope_context.organization_id
                                : scope_type === "workspace"
                                  ? policy.scope_context.workspace_id
                                  : "";
                            setRowPolicyEntry({ ...rowPolicyEntry, scope_type, scope_id });
                          }}
                        >
                          <option value="organization">Organization</option>
                          <option value="workspace">Workspace</option>
                          <option value="department">Department</option>
                          <option value="role">Role</option>
                        </Select>
                        <Select
                          aria-label="EKIP scope member"
                          value={rowPolicyEntry.scope_id}
                          onChange={(event) =>
                            setRowPolicyEntry({ ...rowPolicyEntry, scope_id: event.target.value })
                          }
                        >
                          {rowPolicyEntry.scope_type === "organization" && (
                            <option value={policy.scope_context.organization_id}>Current organization</option>
                          )}
                          {rowPolicyEntry.scope_type === "workspace" && (
                            <option value={policy.scope_context.workspace_id}>Current workspace</option>
                          )}
                          {rowPolicyEntry.scope_type === "department" &&
                            policy.departments.map((department) => (
                              <option key={department.id} value={department.id}>{department.name}</option>
                            ))}
                          {rowPolicyEntry.scope_type === "role" &&
                            policy.available_roles.map((role) => (
                              <option key={role.id} value={role.id}>{role.name}</option>
                            ))}
                        </Select>
                        <input
                          className="form-control"
                          aria-label="Company identifier value"
                          placeholder="Exact external identifier"
                          value={rowPolicyEntry.external_value}
                          onChange={(event) =>
                            setRowPolicyEntry({ ...rowPolicyEntry, external_value: event.target.value })
                          }
                        />
                        <Button type="button" variant="secondary" onClick={addRowPolicy}>
                          Add row mapping
                        </Button>
                      </div>
                    )}
                    <ul className="space-y-1.5 text-xs">
                      {rowPolicyDraft.map((mapping, index) => (
                        <li
                          key={`${mapping.schema_name}.${mapping.table_name}.${mapping.column_name}.${mapping.scope_type}.${mapping.scope_id}.${index}`}
                          className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-rail px-3 py-1.5"
                        >
                          <span className="font-mono text-content">
                            {mapping.schema_name}.{mapping.table_name}.{mapping.column_name}
                          </span>
                          <span className="text-secondary">
                            {mapping.scope_type} → {mapping.external_value}
                          </span>
                          <button
                            type="button"
                            className="ml-auto text-danger hover:underline"
                            aria-label="Remove row mapping"
                            onClick={() =>
                              setRowPolicyDraft((current) =>
                                current.filter((_, itemIndex) => itemIndex !== index)
                              )
                            }
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {policyError && <StatusBanner tone="error" message={policyError} />}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={policyBusy || deletingId === source.id}
                    onClick={savePolicy}
                  >
                    {policyBusy ? "Saving…" : "Save policy"}
                  </Button>
                  {policy.is_active ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={policyBusy || deletingId === source.id}
                      onClick={() => setSourceActive(false)}
                    >
                      Disable source
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={policyBusy || deletingId === source.id}
                      onClick={() => setSourceActive(true)}
                    >
                      Activate source
                    </Button>
                  )}
                  <span className="text-xs text-muted">
                    Policy updates disable the source until it is explicitly activated again.
                  </span>
                </div>
              </section>
            )}
          </Card>
        ))}
      </section>
    </PageTransition>
  );
}
