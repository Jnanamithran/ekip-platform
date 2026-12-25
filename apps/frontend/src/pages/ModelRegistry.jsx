import { useCallback, useEffect, useState } from "react";
import { apiFetch, getOrganizationRoles } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import Models from "./Models";

const root = "/api/model-registry";
const types = { OLLAMA: "Ollama", OPENAI_COMPATIBLE: "OpenAI compatible", OPENAI: "OpenAI", GEMINI: "Gemini", ANTHROPIC: "Anthropic" };
const searchProviders = { NONE: "None", PROVIDER_NATIVE: "Model provider", TAVILY: "Tavily", BRAVE: "Brave", EXA: "Exa", SEARXNG: "SearXNG" };
const flags = {
  is_enabled: "Enabled", is_default: "Workspace default", is_fallback: "Fallback", supports_vision: "Vision",
  supports_tools: "Tools", supports_thinking: "Thinking", supports_web_search: "Web search",
  allow_restricted_docs: "Allow this model to receive internal excerpts",
};
const split = (text) => text.split(",").map((entry) => entry.trim()).filter(Boolean);

function Checkbox({ label, checked, change }) {
  return <label className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" checked={checked}
    onChange={(event) => change(event.target.checked)} />{label}</label>;
}

function Roles({ selected, roles, onChange }) {
  return <fieldset className="max-h-40 overflow-auto p-1 text-sm">
    <legend className="font-medium">Allowed roles</legend>
    {roles.map(({ id, name }) => <Checkbox key={id} label={name} checked={selected.includes(id)}
      change={(enabled) => onChange(enabled ? [...selected, id] : selected.filter((role) => role !== id))} />)}
  </fieldset>;
}

function RoleAvailability({ loading, error, onRetry }) {
  if (loading) return <p className="text-xs text-muted" role="status">Loading available roles…</p>;
  if (!error) return null;
  return <StatusBanner tone="error" message={"Could not load available roles: " + error} onRetry={onRetry} />;
}

function Editor({ editing, providers, roles, rolesLoading, rolesError, retryRoles, discovered, busy, error, onClose, save }) {
  const { kind, row = {} } = editing;
  const model = kind === "models";
  const [draft, setDraft] = useState(model
    ? { provider_id: providers[0]?.id || "", model_id: "", display_name: "", description: "", context_window: 4096,
      is_enabled: true, allowed_role_ids: [], hardware_notes: "", ...row }
    : { type: "OLLAMA", name: "", base_url: "http://ollama:11434", is_enabled: false, ...row });
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const field = (key, label, type = "text", required = false) => (
    <Input label={label} type={type} value={draft[key] ?? ""} required={required}
      onChange={(event) => update(key, type === "number" ? (event.target.value ? Number(event.target.value) : null) : event.target.value)} />
  );
  return (
    <Modal title={(row.id ? "Edit " : "Add ") + (model ? "model" : "provider")} onClose={onClose} busy={busy}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (model && (rolesLoading || rolesError)) return;
        save(root + "/" + kind + (row.id ? "/" + row.id : ""), row.id ? "PUT" : "POST", draft);
      }}>
        {model ? <>
          <Select label="Provider" value={draft.provider_id} onChange={(event) => update("provider_id", event.target.value)}>
            {providers.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </Select>
          {discovered[draft.provider_id]?.length > 0 && <Select label="Discovered model"
            value={discovered[draft.provider_id].includes(draft.model_id) ? draft.model_id : ""}
            onChange={(event) => setDraft({ ...draft, model_id: event.target.value, display_name: event.target.value })}>
            <option value="">Enter model ID manually</option>
            {discovered[draft.provider_id].map((id) => <option value={id} key={id}>{id}</option>)}
          </Select>}
          {field("model_id", "Exact model ID", "text", true)}
          {field("display_name", "Display name", "text", true)}
          {field("description", "Description")}
          <div className="grid gap-2 sm:grid-cols-2">
            {field("context_window", "Context window", "number", true)}
            {field("hardware_notes", "VRAM and hardware notes")}
            {field("max_tokens_per_day", "Daily token budget", "number")}
            {field("rate_limit_rpm", "Requests per minute", "number")}
          </div>
          <div className="grid sm:grid-cols-2">
            {Object.entries(flags).map(([key, label]) => <Checkbox key={key} label={label} checked={Boolean(draft[key])}
              change={(value) => update(key, value)} />)}
          </div>
          <RoleAvailability loading={rolesLoading} error={rolesError} onRetry={retryRoles} />
          <Roles selected={draft.allowed_role_ids} roles={roles} onChange={(value) => update("allowed_role_ids", value)} />
          {!rolesLoading && !rolesError && !draft.allowed_role_ids.length &&
            <p className="text-xs text-secondary">An empty role list allows every workspace role.</p>}
        </> : <>
          {field("name", "Name", "text", true)}
          <Select label="Provider type" value={draft.type} onChange={(event) => update("type", event.target.value)}>
            {Object.entries(types).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
          </Select>
          {["OLLAMA", "OPENAI_COMPATIBLE"].includes(draft.type) && field("base_url", "Deployment-approved base URL", "url", true)}
          <Input label={row.hasApiKey ? "New API key · current key ends in " + row.apiKeyLast4 : "API key"}
            type="password" autoComplete="new-password" value={draft.api_key ?? ""}
            onChange={(event) => update("api_key", event.target.value)} />
          {row.hasApiKey && <Button type="button" size="sm" variant="ghost" onClick={() => update("api_key", null)}>
            {draft.api_key === null ? "Key will be cleared" : "Clear saved key"}
          </Button>}
          <Checkbox label="Enable provider" checked={draft.is_enabled} change={(value) => update("is_enabled", value)} />
        </>}
        {error && <StatusBanner tone="error" message={error} />}
        <Button type="submit" disabled={busy || (model && (!draft.provider_id || rolesLoading || Boolean(rolesError)))}>Save</Button>
      </form>
    </Modal>
  );
}

function SearchSettings({ initial, roles, rolesLoading, rolesError, retryRoles, save, busy }) {
  const [draft, setDraft] = useState(initial);
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (rolesLoading || rolesError) return;
      save(root + "/web-search", "PUT", draft, false);
    }}>
      <Checkbox label="Enable Web Search" checked={draft.is_enabled} change={(value) => update("is_enabled", value)} />
      <Select label="Search provider" value={draft.provider} onChange={(event) => update("provider", event.target.value)}>
        {Object.entries(searchProviders).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
      </Select>
      {draft.provider === "SEARXNG" && <Input label="Approved SearXNG URL" type="url" value={draft.base_url || ""}
        onChange={(event) => update("base_url", event.target.value)} />}
      {["BRAVE", "EXA", "TAVILY"].includes(draft.provider) && <Input label="Search API key" type="password" autoComplete="new-password"
        value={draft.api_key || ""} onChange={(event) => update("api_key", event.target.value)} />}
      <Input label="Allowed domains, comma separated" defaultValue={draft.safe_domains.join(", ")}
        onChange={(event) => update("safe_domains", split(event.target.value))} />
      <Input label="Blocked domains, comma separated" defaultValue={draft.blocked_domains.join(", ")}
        onChange={(event) => update("blocked_domains", split(event.target.value))} />
      <RoleAvailability loading={rolesLoading} error={rolesError} onRetry={retryRoles} />
      <Roles selected={draft.allowed_role_ids} roles={roles} onChange={(value) => update("allowed_role_ids", value)} />
      <Button type="submit" disabled={busy || rolesLoading || Boolean(rolesError)}>Save search policy</Button>
    </form>
  );
}

export default function ModelRegistry() {
  const [data, setData] = useState(null);
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState("");
  const [editing, setEditing] = useState(null);
  const [remove, setRemove] = useState(null);
  const [pull, setPull] = useState(null);
  const [tag, setTag] = useState("");
  const [discovered, setDiscovered] = useState({});
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => apiFetch(root).then(setData);
  const loadRoles = useCallback(async () => {
    try {
      const result = await getOrganizationRoles();
      setRoles(result.roles ?? []);
      setRolesError("");
    } catch (failure) {
      setRolesError(failure.message);
    } finally {
      setRolesLoading(false);
    }
  }, []);
  const retryRoles = useCallback(() => {
    setRolesLoading(true);
    setRolesError("");
    loadRoles();
  }, [loadRoles]);
  useEffect(() => {
    const timer = setTimeout(() => {
      refresh().catch((failure) => setError(failure.message));
      loadRoles();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadRoles]);

  async function save(path, method, body, close = true) {
    setError(""); setNotice(""); setBusy(true);
    try {
      const result = await apiFetch(path, { method, ...(body && { body: JSON.stringify(body) }) });
      if (path.endsWith("/probe")) {
        const id = path.split("/").at(-2);
        setDiscovered((current) => ({ ...current, [id]: result.models }));
        setNotice("Provider reachable · " + result.latency_ms + " ms · " + result.models.length + " models");
      }
      if (close) { setEditing(null); setRemove(null); setPull(null); }
      await refresh();
      window.dispatchEvent(new Event("ekip:model-registry-changed"));
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const providerPath = (provider) => root + "/providers/" + provider.id;
  return (
    <section className="space-y-4">
      {error && !editing && <StatusBanner tone="error" message={error} />}
      {notice && <StatusBanner tone="success" message={notice} />}
      <details open className="space-y-3"><summary className="cursor-pointer text-sm font-medium">Local inventory and benchmarks</summary><Models /></details>
      {data && <>
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">Providers</h2>
            <Button onClick={() => { setError(""); setEditing({ kind: "providers" }); }}>Add provider</Button>
          </div>
          <p className="text-sm text-secondary">Local GPU and self-hosted providers. External APIs are optional and disabled by default.</p>
          {data.providers.map((provider) => <div key={provider.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
            <div><p className="font-medium">{provider.name}</p>
              <p className="text-xs text-secondary">{types[provider.type]} · {provider.is_external ? "Cloud" : "Local"} · {provider.is_enabled ? "Enabled" : "Disabled"}{provider.last_health_status ? " · " + provider.last_health_status : ""}</p>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => save(providerPath(provider) + "/probe", "POST", {})}>Test & discover</Button>
              {provider.type === "OLLAMA" && !provider.is_external && <Button variant="ghost" size="sm" onClick={() => { setTag(""); setPull(provider); }}>Pull model</Button>}
              <Button variant="ghost" size="sm" onClick={() => setEditing({ kind: "providers", row: provider })}>Edit</Button>
              <Button variant="ghost" size="sm" onClick={() => setRemove({ path: providerPath(provider), label: provider.name })}>Remove</Button>
            </div>
          </div>)}
        </Card>
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Models</h2>
            <Button disabled={!data.providers.length} onClick={() => setEditing({ kind: "models" })}>Add any model</Button></div>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="text-secondary"><tr><th className="py-2">Model</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{data.models.map((model) => <tr key={model.id} className="border-t border-line">
              <td className="py-2 pr-2">{model.display_name}<p className="font-mono text-xs text-muted">{model.model_id}</p></td>
              <td>{[model.is_enabled ? "Enabled" : "Disabled", model.is_default && "Default", model.is_fallback && "Fallback"].filter(Boolean).join(" · ")}</td>
              <td className="whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: "models", row: model })}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => setRemove({ path: root + "/models/" + model.id, label: model.display_name })}>Remove</Button>
              </td>
            </tr>)}</tbody>
          </table></div>
        </Card>
        <Card className="space-y-3 p-4">
          <h2 className="font-semibold">Web Search settings</h2>
          <SearchSettings initial={data.search} roles={roles} rolesLoading={rolesLoading} rolesError={rolesError}
            retryRoles={retryRoles} save={save} busy={busy} />
        </Card>
      </>}
      {editing && data && <Editor key={editing.kind + (editing.row?.id || "new")} editing={editing}
        providers={data.providers} roles={roles} rolesLoading={rolesLoading} rolesError={rolesError} retryRoles={retryRoles}
        busy={busy} discovered={discovered} error={error} onClose={() => setEditing(null)} save={save} />}
      {remove && <Modal title="Remove configuration?" onClose={() => setRemove(null)} busy={busy}>
        <p className="mb-4 text-sm">{remove.label} will be removed from the workspace registry. Defaults and active selections may change.</p>
        <Button variant="danger" disabled={busy} onClick={() => save(remove.path, "DELETE")}>Remove</Button>
      </Modal>}
      {pull && <Modal title="Pull Ollama model" onClose={() => setPull(null)} busy={busy}>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save(providerPath(pull) + "/probe", "POST", { pull: tag }); }}>
          <Input label="Exact model tag" value={tag} onChange={(event) => setTag(event.target.value)} required />
          <Button type="submit" disabled={busy}>{busy ? "Pulling…" : "Pull model"}</Button>
        </form>
      </Modal>}
    </section>
  );
}
