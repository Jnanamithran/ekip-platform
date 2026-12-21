import { useCallback, useEffect, useState } from "react";
import { MessageSquare, Trash2 } from "lucide-react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function SlackBots() {
  const [bots, setBots] = useState([]);
  const [assistants, setAssistants] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [channels, setChannels] = useState("");
  const [assistantId, setAssistantId] = useState("");
  const [botToken, setBotToken] = useState("");
  const [appToken, setAppToken] = useState("");
  const [respondToDm, setRespondToDm] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [botRes, asstRes] = await Promise.all([
        apiFetch("/admin/slack-bots"),
        apiFetch("/ai/assistants").catch(() => ({ assistants: [] })),
      ]);
      setBots(botRes.slack_bots || []);
      setAssistants(asstRes.assistants || []);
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
    setChannels("");
    setAssistantId("");
    setBotToken("");
    setAppToken("");
    setRespondToDm(false);
    setEnabled(true);
  }

  function startEdit(bot) {
    setEditingId(bot.id);
    setFormOpen(true);
    setName(bot.name);
    setChannels((bot.channel_ids || []).join(", "));
    setAssistantId(bot.assistant_id || "");
    setBotToken("");
    setAppToken("");
    setRespondToDm(Boolean(bot.respond_to_dm));
    setEnabled(Boolean(bot.enabled));
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const channel_ids = channels.split(",").map((c) => c.trim()).filter(Boolean);
      await apiFetch(editingId ? `/admin/slack-bots/${encodeURIComponent(editingId)}` : "/admin/slack-bots", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({
          name,
          channel_ids,
          assistant_id: assistantId || null,
          respond_to_dm: respondToDm,
          enabled,
          ...(botToken.trim() && { bot_token: botToken.trim() }),
          ...(appToken.trim() && { app_token: appToken.trim() }),
        }),
      });
      setNotice(editingId ? "Slack bot updated." : "Slack bot saved (tokens encrypted at rest).");
      resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    setError("");
    try {
      await apiFetch(`/admin/slack-bots/${encodeURIComponent(id)}`, { method: "DELETE" });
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
        message="This screen stores encrypted Slack bot configurations only. No live Slack Socket Mode listener is running yet."
      />
      <Button type="button" onClick={() => { resetForm(); setFormOpen(true); }}>
        <MessageSquare className="size-3.5" aria-hidden="true" /> Add Slack bot
      </Button>

      {formOpen && <Modal title={editingId ? "Edit Slack bot" : "Add Slack bot"} onClose={resetForm}>
        {error && <StatusBanner tone="error" message={error} className="mb-3" onDismiss={() => setError("")} />}
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input id="slack-name" label="Bot configuration name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Support Slack Bot" />
            <Input id="slack-channels" label="Channel IDs (comma-separated)" value={channels} onChange={(e) => setChannels(e.target.value)} placeholder="C01234567, C09876543" />
            <Select id="slack-assistant" label="Default Team Assistant" value={assistantId} onChange={(e) => setAssistantId(e.target.value)}>
              <option value="">Workspace default Ask</option>
              {assistants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
            <Input id="slack-bot-token" label="Bot Token (xoxb-...)" type="password" autoComplete="new-password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder={editingId ? "Leave blank to keep existing" : "xoxb-..."} />
            <Input id="slack-app-token" label="App-Level Token (xapp-...)" type="password" autoComplete="new-password" value={appToken} onChange={(e) => setAppToken(e.target.value)} placeholder={editingId ? "Leave blank to keep existing" : "xapp-..."} />
          </div>
          <div className="flex flex-wrap gap-4">
            <Checkbox id="slack-dm" label="Respond to direct messages" checked={respondToDm} onChange={(e) => setRespondToDm(e.target.checked)} />
            <Checkbox id="slack-enabled" label="Enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!name.trim()}>
              <MessageSquare className="size-3.5" aria-hidden="true" /> {editingId ? "Save Changes" : "Add Slack Bot"}
            </Button>
            {editingId && <Button type="button" variant="secondary" onClick={resetForm}>Cancel</Button>}
          </div>
        </form>
      </Modal>}

      {error && !formOpen && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {bots.map((b) => (
          <Card key={b.id} className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-content">{b.name}</h2>
                <p className="text-xs font-mono text-muted mt-0.5">{(b.channel_ids || []).length} channels · {b.has_bot_token ? "Bot token stored" : "No bot token"}</p>
              </div>
              <Badge tone={b.enabled ? "success" : "neutral"}>{b.enabled ? "Enabled" : "Paused"}</Badge>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(b)}>Edit</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => remove(b.id)}>
                <Trash2 className="size-3.5" aria-hidden="true" /> Delete
              </Button>
            </div>
          </Card>
        ))}
        {bots.length === 0 && <p className="text-sm text-muted">No Slack bots configured yet.</p>}
      </div>
    </div>
  );
}
