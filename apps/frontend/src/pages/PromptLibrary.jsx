import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Pencil, Trash2, X } from "lucide-react";
import Card from "../components/ui/Card";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Checkbox from "../components/ui/Checkbox";
import StatusBanner from "../components/ui/StatusBanner";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import {
  createSavedPrompt,
  deleteSavedPrompt,
  getSavedPrompts,
  updateSavedPrompt,
} from "../lib/apiClient";
import { promptCommand } from "../lib/promptCommand";

const emptyDraft = { name: "", content: "", is_team: false };

export default function PromptLibrary() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canManageTeamPrompts =
    hasPermission(user, "prompts:manage_team") || hasPermission(user, "workspace:manage");
  const [prompts, setPrompts] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await getSavedPrompts();
      setPrompts(result.prompts);
    } catch (err) {
      setError(err.message || "Could not load prompts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!deleteTarget) return undefined;
    function onKeyDown(event) {
      if (event.key === "Escape") setDeleteTarget(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget]);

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
        <h1 className="text-2xl font-semibold tracking-tight text-content">Prompt Library</h1>
        <p className="text-sm text-secondary">
          Save reusable questions. Type <code className="rounded bg-subtle px-1 py-0.5 text-xs">/</code> in Ask to run a saved prompt with your current permissions.
        </p>
      </div>

      {error && (
        <StatusBanner
          tone="error"
          message={error}
          onRetry={load}
          onDismiss={() => setError("")}
        />
      )}
      {notice && (
        <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />
      )}

      <Card className="p-5">
        <form className="flex flex-col gap-3.5" onSubmit={save}>
          <h2 className="text-sm font-semibold text-content">
            {editingId ? "Edit prompt" : "Save a prompt"}
          </h2>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
            Name
            <input
              className="form-control"
              maxLength={100}
              required
              placeholder="e.g. Quarterly Risk Summary"
              value={draft.name}
              onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
            Question or reusable prompt
            <textarea
              className="form-control min-h-24 resize-y"
              rows={4}
              maxLength={4000}
              required
              placeholder="Summarize key risks and changes across Q4 policy updates..."
              value={draft.content}
              onChange={(event) => setDraft((current) => ({ ...current, content: event.target.value }))}
            />
          </label>
          {!editingId && canManageTeamPrompts && (
            <Checkbox
              checked={draft.is_team}
              onChange={(event) =>
                setDraft((current) => ({ ...current, is_team: event.target.checked }))
              }
              label="Share with this workspace"
              description="Workspace members will be able to invoke this slash command in Ask."
            />
          )}
          <div className="flex gap-2 pt-1">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : editingId ? "Update prompt" : "Save prompt"}
            </Button>
            {editingId && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditingId("");
                  setDraft(emptyDraft);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      </Card>

      {loading && <p role="status" className="text-sm text-muted">Loading prompts…</p>}
      {!loading && !prompts.length && (
        <Card className="p-5 text-sm text-muted">No saved prompts yet.</Card>
      )}
      <div className="grid gap-3">
        {prompts.map((prompt) => (
          <Card key={prompt.id} className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-content">{prompt.name}</h2>
                  <Badge tone={prompt.is_team ? "accent" : "neutral"}>
                    {prompt.is_team ? "Workspace" : "Personal"}
                  </Badge>
                </div>
                <p className="mt-1 font-mono text-xs text-accent">{promptCommand(prompt.name)}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" variant="secondary" size="sm" onClick={() => apply(prompt)}>
                  <Play className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  Use prompt
                </Button>
                {prompt.can_manage && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => edit(prompt)}>
                    <Pencil className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    Edit
                  </Button>
                )}
                {prompt.can_manage && (
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleteTarget(prompt)}>
                    <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    Delete
                  </Button>
                )}
              </div>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-secondary">
              {prompt.content}
            </p>
          </Card>
        ))}
      </div>

      {deleteTarget && (
        <ModalBackdrop
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDeleteTarget(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-prompt-title"
            className="w-[min(28rem,calc(100%-2rem))] rounded-xl border border-line bg-surface p-5 text-content shadow-2xl"
          >
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                remove();
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="delete-prompt-title" className="text-base font-semibold">
                    Delete saved prompt?
                  </h2>
                  <p className="mt-1.5 text-sm text-secondary">
                    {deleteTarget.name} will be removed from your prompt library.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  aria-label="Close dialog"
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-content"
                >
                  <X className="size-4" strokeWidth={1.75} />
                </button>
              </div>
              {error && <StatusBanner tone="error" message={error} />}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="danger">
                  Delete prompt
                </Button>
              </div>
            </form>
          </section>
        </ModalBackdrop>
      )}
    </PageTransition>
  );
}
