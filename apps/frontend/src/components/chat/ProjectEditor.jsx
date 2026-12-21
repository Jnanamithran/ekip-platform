import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import { useAuth } from "../../lib/AuthContext";
import { hasPermission } from "../../lib/nav";
import Button from "../ui/Button";
import Input from "../ui/Input";
import Modal from "../ui/Modal";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";
import { modelOptions } from "../account/Preferences";
import ScopeFields from "./ScopeFields";

export default function ProjectEditor({ project, onClose, onSave }) {
  const { bootstrap, user } = useAuth();
  const canSearch = hasPermission(user, "documents:search");
  const [draft, setDraft] = useState({
    name: "", description: "", icon: "folder", is_shared: false, default_assistant_id: "", default_model_id: "", ...project,
  });
  const [scope, setScope] = useState({ documentIds: project.document_ids, connectorIds: project.connector_ids });
  const [assistants, setAssistants] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (canSearch) apiFetch("/ai/assistants").then((data) => setAssistants(data.assistants)).catch(() => {});
  }, [canSearch]);
  const field = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiFetch(project.id ? "/api/projects/" + encodeURIComponent(project.id) : "/api/projects", {
        method: project.id ? "PUT" : "POST",
        body: JSON.stringify({ ...draft, default_model_id: draft.default_model_id || null,
          default_assistant_id: draft.default_assistant_id || null,
          document_ids: scope.documentIds || [], connector_ids: scope.connectorIds || [] }),
      });
      onSave();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={project.id ? "Edit project" : "New project"} onClose={onClose} busy={busy}>
      <form className="space-y-3" onSubmit={submit}>
        <Input label="Name" required maxLength={80} value={draft.name} onChange={(event) => field("name", event.target.value)} />
        <Input label="Description" maxLength={500} value={draft.description} onChange={(event) => field("description", event.target.value)} />
        <Select label="Icon" value={draft.icon} onChange={(event) => field("icon", event.target.value)}>
          <option value="folder">Folder</option><option value="book">Book</option>
          <option value="briefcase">Briefcase</option><option value="star">Star</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.is_shared} onChange={(event) => field("is_shared", event.target.checked)} />
          Share project with workspace
        </label>
        <Select label="Default model" value={draft.default_model_id || ""} onChange={(event) => field("default_model_id", event.target.value)}>
          {modelOptions(bootstrap?.availableModels || [])}
        </Select>
        {canSearch && <Select label="Default assistant" value={draft.default_assistant_id || ""}
          onChange={(event) => field("default_assistant_id", event.target.value)}>
          <option value="">None</option>
          {assistants.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </Select>}
        {canSearch && <details className="text-sm">
          <summary className="mb-2">Pinned documents and connectors</summary>
          <ScopeFields showDepartments={false} value={scope} onChange={setScope} />
        </details>}
        {error && <StatusBanner tone="error" message={error} />}
        <Button type="submit" disabled={busy || !draft.name.trim()}>{busy ? "Saving…" : "Save project"}</Button>
      </form>
    </Modal>
  );
}
