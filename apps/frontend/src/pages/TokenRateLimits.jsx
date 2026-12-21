import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { apiFetch, getOrganizationRoles } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function TokenRateLimits() {
  const [limits, setLimits] = useState([]);
  const [roles, setRoles] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopeType, setScopeType] = useState("global");
  const [roleId, setRoleId] = useState("");
  const [maxTokens, setMaxTokens] = useState(100000);
  const [maxQueries, setMaxQueries] = useState(500);
  const [windowHours, setWindowHours] = useState(24);
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [limRes, roleRes] = await Promise.all([
        apiFetch("/admin/token-rate-limits"),
        getOrganizationRoles().catch(() => ({ roles: [] })),
      ]);
      setLimits(limRes.limits || []);
      setRoles(roleRes.roles || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setFormOpen(false);
    setName("");
    setScopeType("global");
    setRoleId("");
    setMaxTokens(100000);
    setMaxQueries(500);
    setWindowHours(24);
    setEnabled(true);
  }

  function startEdit(item) {
    setEditingId(item.id);
    setFormOpen(true);
    setName(item.name);
    setScopeType(item.scope_type);
    setRoleId(item.role_id || "");
    setMaxTokens(item.max_tokens_per_window);
    setMaxQueries(item.max_queries_per_window);
    setWindowHours(item.window_hours);
    setEnabled(Boolean(item.enabled));
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiFetch(editingId ? `/admin/token-rate-limits/${encodeURIComponent(editingId)}` : "/admin/token-rate-limits", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({
          name,
          scope_type: scopeType,
          role_id: scopeType === "role" ? roleId : null,
          max_tokens_per_window: Number(maxTokens),
          max_queries_per_window: Number(maxQueries),
          window_hours: Number(windowHours),
          enabled,
        }),
      });
      setNotice(editingId ? "Rate limit updated." : "Rate limit created.");
      resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    setError("");
    try {
      await apiFetch(`/admin/token-rate-limits/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  const roleName = (id) => roles.find((r) => r.id === id)?.name || id;

  return (
    <div className="space-y-4">
      <StatusBanner
        tone="warning"
        title="Not active at runtime"
        message="This screen stores quota rules only. Per-window token quotas are not enforced against Ask or local Ollama requests yet."
      />
      <Button type="button" onClick={() => { resetForm(); setFormOpen(true); }}>
        <Plus className="size-3.5" aria-hidden="true" /> Add rate limit
      </Button>

      {formOpen && <Modal title={editingId ? "Edit token rate limit" : "Add token rate limit"} onClose={resetForm}>
        {error && <StatusBanner tone="error" message={error} className="mb-3" onDismiss={() => setError("")} />}
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Input id="trl-name" label="Rule name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Daily Standard Quota" />
            <Select id="trl-scope" label="Scope" value={scopeType} onChange={(e) => setScopeType(e.target.value)}>
              <option value="global">Global (Workspace)</option>
              <option value="role">Specific Role</option>
            </Select>
            {scopeType === "role" && (
              <Select id="trl-role" label="Target Role" value={roleId} onChange={(e) => setRoleId(e.target.value)} required>
                <option value="">Select role...</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            )}
            <Input id="trl-tokens" label="Max tokens / window" type="number" min={1000} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} required />
            <Input id="trl-queries" label="Max queries / window" type="number" min={1} value={maxQueries} onChange={(e) => setMaxQueries(e.target.value)} required />
            <Input id="trl-hours" label="Window (hours)" type="number" min={1} max={720} value={windowHours} onChange={(e) => setWindowHours(e.target.value)} required />
          </div>
          <Checkbox id="trl-enabled" label="Enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!name.trim() || (scopeType === "role" && !roleId)}>
              <Plus className="size-3.5" aria-hidden="true" /> {editingId ? "Save Changes" : "Add Rate Limit"}
            </Button>
            {editingId && <Button type="button" variant="secondary" onClick={resetForm}>Cancel</Button>}
          </div>
        </form>
      </Modal>}

      {error && !formOpen && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}

      <Card className="overflow-x-auto">
        {limits.length === 0 ? (
          <p className="p-6 text-sm text-muted">No token rate limits configured yet.</p>
        ) : (
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Scope</th>
                <th className="px-4 py-3 font-medium">Budget</th>
                <th className="px-4 py-3 font-medium">Window</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {limits.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-medium text-content">{l.name}</td>
                  <td className="px-4 py-3 text-xs text-secondary">{l.scope_type === "role" ? `Role: ${roleName(l.role_id)}` : "Global"}</td>
                  <td className="px-4 py-3 text-xs font-mono text-secondary">{l.max_tokens_per_window.toLocaleString()} tok / {l.max_queries_per_window} req</td>
                  <td className="px-4 py-3 text-xs font-mono text-muted">{l.window_hours}h</td>
                  <td className="px-4 py-3"><Badge tone={l.enabled ? "success" : "neutral"}>{l.enabled ? "Enabled" : "Paused"}</Badge></td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(l)}>Edit</Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => remove(l.id)}>
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
