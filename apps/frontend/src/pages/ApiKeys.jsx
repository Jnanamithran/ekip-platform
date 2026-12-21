import { useCallback, useEffect, useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import StatusBanner from "../components/ui/StatusBanner";

export default function ApiKeys() {
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState("");
  const [days, setDays] = useState(30);
  const [createdToken, setCreatedToken] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch("/admin/api-keys");
      setKeys(data.keys || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setCreatedToken("");
    try {
      const res = await apiFetch("/v1/api-keys", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), expires_in_days: Number(days) }),
      });
      setCreatedToken(res.token || "");
      setName("");
      setFormOpen(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id) {
    setError("");
    try {
      await apiFetch(`/admin/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <Button type="button" onClick={() => { setError(""); setFormOpen(true); }}>
        <KeyRound className="size-3.5" aria-hidden="true" /> Create API key
      </Button>

      {formOpen && <Modal title="Create API key" busy={busy} onClose={() => setFormOpen(false)}>
        {error && <StatusBanner tone="error" message={error} className="mb-3" onDismiss={() => setError("")} />}
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Input id="apikey-name" label="New API key name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="CI integration key" required />
          </div>
          <div className="w-36">
            <Input id="apikey-days" label="Expires (days)" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} required />
          </div>
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create key"}
          </Button>
        </form>
      </Modal>}

      {createdToken && (
        <StatusBanner tone="success" title="Copy this key now — it will not be shown again">
          <code className="mt-1 block break-all rounded bg-subtle p-2 font-mono text-xs text-content">{createdToken}</code>
        </StatusBanner>
      )}
      {error && !formOpen && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}

      <Card className="overflow-x-auto">
        {keys.length === 0 ? (
          <p className="p-6 text-sm text-muted">No workspace API keys created yet.</p>
        ) : (
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Owner</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Expires</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {keys.map((k) => {
                const revoked = Boolean(k.revoked_at);
                const expired = !revoked && new Date(k.expires_at) < new Date();
                return (
                  <tr key={k.id}>
                    <td className="px-4 py-3 font-medium text-content">{k.name}</td>
                    <td className="px-4 py-3 text-xs text-secondary">{k.owner_email || k.user_id}</td>
                    <td className="px-4 py-3">
                      {revoked ? <Badge tone="danger">Revoked</Badge> : expired ? <Badge tone="warning">Expired</Badge> : <Badge tone="success">Active</Badge>}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-muted">{new Date(k.expires_at).toLocaleDateString()}</td>
                    <td className="px-4 py-3 text-right">
                      {!revoked && (
                        <Button type="button" size="sm" variant="secondary" onClick={() => revoke(k.id)}>
                          <Trash2 className="size-3.5" aria-hidden="true" /> Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
