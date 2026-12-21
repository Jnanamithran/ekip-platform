import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Button from "../ui/Button";
import Card from "../ui/Card";
import Input from "../ui/Input";
import Modal from "../ui/Modal";
import StatusBanner from "../ui/StatusBanner";

const path = "/v1/api-keys";

export default function ApiKeys() {
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [revoke, setRevoke] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => apiFetch(path).then(({ keys: rows }) => setKeys(rows));
  useEffect(() => { refresh().catch((failure) => setError(failure.message)); }, []);

  async function change(method, id) {
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch(id ? path + "/" + encodeURIComponent(id) : path, {
        method, ...(method === "POST" && { body: JSON.stringify({ name }) }),
      });
      if (result?.token) { setSecret(result.token); setName(""); }
      setRevoke(null);
      await refresh();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-base font-semibold">API keys</h2>
      {error && <StatusBanner tone="error" message={error} />}
      {secret && <div className="rounded border border-line p-2">
        <p className="text-sm text-secondary">Copy this key. It appears once.</p>
        <code className="break-all">{secret}</code>
        <Button variant="ghost" onClick={() => setSecret("")}>Dismiss</Button>
      </div>}
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); change("POST"); }}>
        <Input label="Key name" value={name} required maxLength={80} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" disabled={busy || !name.trim()}>Create key</Button>
      </form>
      {keys.map((key) => (
        <div key={key.id} className="flex items-center justify-between gap-3 text-sm">
          <span>{key.name} · {key.revoked_at ? "Revoked" : "Expires " + new Date(key.expires_at).toLocaleDateString()}</span>
          {!key.revoked_at && <Button size="sm" variant="ghost" onClick={() => setRevoke(key)}>Revoke</Button>}
        </div>
      ))}
      {revoke && <Modal title="Revoke API key?" onClose={() => setRevoke(null)} busy={busy}>
        <p className="mb-4 text-sm">{revoke.name} will stop authenticating requests.</p>
        <Button variant="danger" disabled={busy} onClick={() => change("DELETE", revoke.id)}>Revoke key</Button>
      </Modal>}
    </Card>
  );
}
