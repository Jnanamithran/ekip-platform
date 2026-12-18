import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Card from "../components/ui/Card";
import Button from "../components/ui/Button";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import { createSavedPrompt, deleteSavedPrompt, getSavedPrompts, updateSavedPrompt } from "../lib/apiClient";
import { promptCommand } from "../lib/promptCommand";

const emptyDraft = { name: "", content: "", is_team: false };

export default function PromptLibrary() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canManageWorkspace = hasPermission(user, "workspace:manage");
  const [prompts, setPrompts] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const deleteDialog = useRef(null);

  useEffect(() => {
    if (!deleteTarget) return;
    const dialog = deleteDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [deleteTarget]);

  async function load() {
    try {
      const result = await getSavedPrompts();
      setPrompts(result.prompts);
    } catch (err) {
      setError(err.message || "Could not load prompts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  function edit(prompt) {
    setEditingId(prompt.id);
    setDraft({ name: prompt.name, content: prompt.content, is_team: prompt.is_team });
    setNotice("");
    setError("");
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (editingId) await updateSavedPrompt(editingId, draft);
      else await createSavedPrompt(draft);
      setDraft(emptyDraft);
      setEditingId("");
      setNotice("Prompt saved.");
      await load();
    } catch (err) {
      setError(err.message || "Could not save prompt.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setError("");
    try {
      await deleteSavedPrompt(deleteTarget.id);
      if (editingId === deleteTarget.id) {
        setEditingId("");
        setDraft(emptyDraft);
      }
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err.message || "Could not delete prompt.");
    }
  }

  function apply(prompt) {
    window.sessionStorage.setItem("ekip:ask-prompt", prompt.content);
    navigate("/app/ask");
  }

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Prompt library</h1>
        <p className="text-sm text-muted">Save reusable questions. Type <code>/</code> in Ask and choose a command to reuse a prompt. Applying a prompt searches with your current permissions.</p>
      </div>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      <Card className="p-5">
        <form className="flex flex-col gap-3" onSubmit={save}>
          <h2 className="text-base font-semibold text-content">{editingId ? "Edit prompt" : "Save a prompt"}</h2>
          <label className="flex flex-col gap-1 text-sm text-muted">Name
            <input className="form-control" maxLength={100} required value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted">Question or reusable prompt
            <textarea className="form-control" rows={4} maxLength={4000} required value={draft.content}
              onChange={(event) => setDraft((current) => ({ ...current, content: event.target.value }))} />
          </label>
          {!editingId && canManageWorkspace && (
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={draft.is_team}
                onChange={(event) => setDraft((current) => ({ ...current, is_team: event.target.checked }))} />
              Share with this workspace
            </label>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Update prompt" : "Save prompt"}</Button>
            {editingId && <Button type="button" variant="secondary" onClick={() => { setEditingId(""); setDraft(emptyDraft); }}>Cancel</Button>}
          </div>
        </form>
      </Card>
      {loading && <p role="status" className="text-sm text-muted">Loading prompts.</p>}
      {!loading && !prompts.length && <Card className="p-5 text-sm text-muted">No saved prompts yet.</Card>}
      {prompts.map((prompt) => (
        <Card key={prompt.id} className="flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-content">{prompt.name}</h2>
              <p className="mt-1 font-mono text-xs text-accent">{promptCommand(prompt.name)}</p>
              <p className="mt-1 text-xs text-muted">{prompt.is_team ? "Workspace prompt" : "Personal prompt"}</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => apply(prompt)}>Use prompt</Button>
              {prompt.can_manage && <Button type="button" variant="ghost" onClick={() => edit(prompt)}>Edit</Button>}
              {prompt.can_manage && <Button type="button" variant="danger" onClick={() => setDeleteTarget(prompt)}>Delete</Button>}
            </div>
          </div>
          <p className="whitespace-pre-wrap text-sm text-content">{prompt.content}</p>
        </Card>
      ))}
      <dialog ref={deleteDialog} aria-labelledby="delete-prompt-title"
        onCancel={(event) => { event.preventDefault(); setDeleteTarget(null); }}
        className="w-[min(28rem,calc(100%-2rem))] rounded-xl border border-line bg-surface p-0 text-content shadow-xl backdrop:bg-overlay">
        <form className="flex flex-col gap-4 p-5" onSubmit={(event) => { event.preventDefault(); remove(); }}>
          <div>
            <h2 id="delete-prompt-title" className="text-lg font-semibold">Delete saved prompt?</h2>
            <p className="mt-2 text-sm text-muted">{deleteTarget?.name} will be removed from your prompt library.</p>
          </div>
          {error && <p role="alert" className="notice notice-error">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger">Delete prompt</Button>
          </div>
        </form>
      </dialog>
    </PageTransition>
  );
}
