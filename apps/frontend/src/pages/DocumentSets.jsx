import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { apiFetch, getDocumentsPage } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Modal from "../components/ui/Modal";
import StatusBanner from "../components/ui/StatusBanner";

export default function DocumentSets() {
  const [sets, setSets] = useState([]);
  const [docs, setDocs] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [setRes, docRes] = await Promise.all([
        apiFetch("/admin/document-sets"),
        getDocumentsPage({ limit: 100 }),
      ]);
      setSets(setRes.document_sets || []);
      setDocs(docRes.documents || []);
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
    setIsPublic(true);
    setSelectedDocIds([]);
  }

  function startEdit(item) {
    setEditingId(item.id);
    setFormOpen(true);
    setName(item.name);
    setDescription(item.description || "");
    setIsPublic(Boolean(item.is_public));
    setSelectedDocIds((item.documents || []).map((d) => d.id));
  }

  function toggleDoc(id) {
    setSelectedDocIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      await apiFetch(editingId ? `/admin/document-sets/${encodeURIComponent(editingId)}` : "/admin/document-sets", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({ name, description, is_public: isPublic, document_ids: selectedDocIds }),
      });
      setNotice(editingId ? "Document set updated." : "Document set created.");
      resetForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    setError("");
    try {
      await apiFetch(`/admin/document-sets/${encodeURIComponent(id)}`, { method: "DELETE" });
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
        message="This screen stores document set records only. Retrieval scoping currently uses folders, roles, and Team Assistants."
      />
      <Button type="button" onClick={() => { resetForm(); setFormOpen(true); }}>
        <Plus className="size-3.5" aria-hidden="true" /> Add document set
      </Button>

      {formOpen && <Modal title={editingId ? "Edit document set" : "Add document set"} className="max-w-2xl" onClose={resetForm}>
        {error && <StatusBanner tone="error" message={error} className="mb-3" onDismiss={() => setError("")} />}
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input id="docset-name" label="Set name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="Engineering Runbooks" />
            <Input id="docset-desc" label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} placeholder="Optional summary" />
          </div>
          <Checkbox id="docset-public" label="Visible to all authorized workspace members" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-secondary">Documents in set ({selectedDocIds.length})</p>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-line bg-background p-2 space-y-1">
              {docs.length === 0 ? (
                <p className="p-2 text-xs text-muted">No documents found in this workspace.</p>
              ) : docs.map((doc) => (
                <Checkbox key={doc.id} id={`doc-${doc.id}`} label={`${doc.filename} (${doc.file_type})`}
                  checked={selectedDocIds.includes(doc.id)} onChange={() => toggleDoc(doc.id)} />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!name.trim()}>
              <Plus className="size-3.5" aria-hidden="true" /> {editingId ? "Save Changes" : "Create Document Set"}
            </Button>
            {editingId && <Button type="button" variant="secondary" onClick={resetForm}>Cancel</Button>}
          </div>
        </form>
      </Modal>}

      {error && !formOpen && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {notice && <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {sets.map((s) => (
          <Card key={s.id} className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-content">{s.name}</h2>
                {s.description && <p className="text-xs text-secondary mt-0.5">{s.description}</p>}
              </div>
              <Badge tone={s.is_public ? "success" : "neutral"}>{s.documents.length} docs</Badge>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(s)}>Edit</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => remove(s.id)}>
                <Trash2 className="size-3.5" aria-hidden="true" /> Delete
              </Button>
            </div>
          </Card>
        ))}
        {sets.length === 0 && <p className="text-sm text-muted">No document sets configured yet.</p>}
      </div>
    </div>
  );
}
