import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function AgentActions() {
  const [actions, setActions] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [method, setMethod] = useState("GET");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await apiFetch("/admin/actions");
      setActions(data.actions || []);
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
    setDescription("");
    setMethod("GET");
    setEndpointUrl("");
    setAuthToken("");
    setEnabled(true);
  }

  function startEdit(a) {
    setEditingId(a.id);
    setFormOpen(true);
    setName(a.name);
    setDescription(a.description || "");
    setMethod(a.method || "GET");
    setEndpointUrl(a.endpoint_url || "");
    setAuthToken("");
    setEnabled(Boolean(a.enabled));
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiFetch(editingId ? `/admin/actions/${encodeURIComponent(editingId)}` : "/admin/actions", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({
          name,
          description,
          method,
          endpoint_url: endpointUrl,
          enabled,
          ...(authToken.trim() && { auth_token: authToken.trim() }),
        }),
      });
      setNotice(editingId ? "Action updated." : "Action created.");
      resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    setError("");
    try {
      await apiFetch(`/admin/actions/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <StatusBanner
        tone="warning"
        title="Not active at runtime"
        message="This screen stores action definitions only. No HTTP action executor is wired into Ask or Assistants yet."
      />
      <Button type="button" onClick={() => { resetForm(); setFormOpen(true); }}>
        <Plus className="size-3.5" aria-hidden="true" /> Add action
      </Button>

      {formOpen && <Modal title={editingId ? "Edit agent action" : "Add agent action"} onClose={resetForm}>
        {error && <StatusBanner tone="error" message={error} className="mb-3" onDismiss={() => setError("")} />}
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input id="action-name" label="Action name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Lookup CRM Ticket" />
            <Select id="action-method" label="HTTP Method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
            <Input id="action-url" label="Endpoint URL" type="url" value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} required placeholder="https://api.example.org/tickets" />
            <Input id="action-token" label="Bearer Auth Token (optional)" type="password" autoComplete="new-password" value={authToken} onChange={(e) => setAuthToken(e.target.value)} placeholder={editingId ? "Leave blank to keep existing" : "Optional secret"} />
          </div>
          <Input id="action-desc" label="Description (when agents should invoke it)" value={description} onChange={(e) => setDescription(e.target.value)} required maxLength={400} />
          <Checkbox id="action-enabled" label="Enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!name.trim() || !endpointUrl.trim()}>
              <Plus className="size-3.5" aria-hidden="true" /> {editingId ? "Save Changes" : "Create Action"}
            </Button>
            {editingId && <Button type="button" variant="secondary" onClick={resetForm}>Cancel</Button>}
          </div>
        </form>
      </Modal>}

      {error && !formOpen && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {actions.map((a) => (
          <Card key={a.id} className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-content">{a.name}</h2>
                <p className="text-xs text-secondary mt-0.5">{a.description}</p>
                <p className="text-xs font-mono text-muted mt-1 break-all">{a.method} {a.endpoint_url}</p>
              </div>
              <Badge tone={a.enabled ? "success" : "neutral"}>{a.enabled ? "Active" : "Paused"}</Badge>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(a)}>Edit</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => remove(a.id)}>
                <Trash2 className="size-3.5" aria-hidden="true" /> Delete
              </Button>
            </div>
          </Card>
        ))}
        {actions.length === 0 && <p className="text-sm text-muted">No custom agent actions configured yet.</p>}
      </div>
    </div>
  );
}
