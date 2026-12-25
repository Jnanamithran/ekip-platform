import { useEffect, useState } from "react";
import { Bot, FileText, MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch, getDocumentsPage } from "../lib/apiClient";
import AnswerResult from "../components/citations/AnswerResult";
import TextPreviewModal from "../components/citations/TextPreviewModal";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

const assistantsPath = "/ai/assistants";
const emptyAssistant = { name: "", instructions: "", model: "default", documents: [] };

function AssistantEditor({ assistant, onSave, onCancel }) {
  const [draft, setDraft] = useState(assistant);
  const [choices, setChoices] = useState([]);
  const [cursor, setCursor] = useState();
  const [file, setFile] = useState("");
  const [docSearch, setDocSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadDocuments(next) {
    try {
      const page = await getDocumentsPage(next, { status: "Indexed", limit: 100 });
      setChoices((current) => (next ? [...current, ...page.documents] : page.documents));
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(failure.message);
    }
  }

  useEffect(() => {
    loadDocuments();
  }, []);

  function change(event) {
    setDraft((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const route = draft.id ? assistantsPath + "/" + encodeURIComponent(draft.id) : assistantsPath;
      const result = await apiFetch(route, {
        method: draft.id ? "PUT" : "POST",
        body: JSON.stringify({
          name: draft.name,
          instructions: draft.instructions,
          model: draft.model,
          document_ids: draft.documents.map(({ id }) => id),
        }),
      });
      await onSave(result.assistant.id);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-line bg-rail px-5 py-3.5">
        <h2 className="text-sm font-semibold text-content">
          {draft.id ? `Edit ${draft.name || "assistant"}` : "Create team assistant"}
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          Scope instructions and indexed source documents for a reusable assistant.
        </p>
      </div>
      <form className="space-y-4 p-5" onSubmit={save}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
            Name
            <input
              className="form-control w-full"
              name="name"
              value={draft.name}
              onChange={change}
              maxLength={80}
              placeholder="e.g. Policy Helper"
              required
            />
          </label>
          <Select label="Model" id="assistant-model" name="model" value={draft.model} onChange={change}>
            <option value="default">Deployment default</option>
            <option value="fallback">Deployment fallback</option>
          </Select>
        </div>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
          Instructions
          <textarea
            className="form-control min-h-24 w-full resize-y"
            name="instructions"
            value={draft.instructions}
            onChange={change}
            maxLength={1600}
            rows={4}
            placeholder="Describe tone, guardrails, and how the assistant should answer using its sources."
            required
          />
        </label>

        <div className="space-y-2.5 rounded-lg border border-line bg-rail/60 p-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-52 flex-1">
              <Select
                label="Indexed documents"
                id="assistant-document"
                value={file}
                onChange={(event) => setFile(event.target.value)}
              >
                <option value="">Select a source</option>
                {choices
                  .filter(({ id }) => !draft.documents.some((doc) => doc.id === id))
                  .map(({ id, filename, department_name }) => (
                    <option value={id} key={id}>
                      {filename}
                      {department_name ? " · " + department_name : ""}
                    </option>
                  ))}
              </Select>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={!file || draft.documents.length >= 30}
              onClick={() => {
                const selected = choices.find(({ id }) => id === file);
                if (selected) {
                  setDraft((current) => ({ ...current, documents: [...current.documents, selected] }));
                }
                setFile("");
              }}
            >
              Add source
            </Button>
            {cursor && (
              <Button type="button" variant="secondary" onClick={() => loadDocuments(cursor)}>
                Load more
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
            <input
              type="search"
              className="form-control min-w-44 flex-1 text-xs"
              placeholder="Filter indexed documents…"
              value={docSearch}
              onChange={(event) => setDocSearch(event.target.value)}
            />
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={draft.documents.length >= 30 || !choices.length}
                onClick={() => {
                  const needle = docSearch.trim().toLowerCase();
                  const matching = choices.filter((doc) =>
                    !needle || (doc.filename || "").toLowerCase().includes(needle)
                  );
                  setDraft((current) => {
                    const seen = new Set(current.documents.map((d) => d.id));
                    const next = [...current.documents];
                    for (const doc of matching) {
                      if (next.length >= 30) break;
                      if (!seen.has(doc.id)) {
                        seen.add(doc.id);
                        next.push(doc);
                      }
                    }
                    return { ...current, documents: next };
                  });
                }}
              >
                Select all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!draft.documents.length}
                onClick={() => setDraft((current) => ({ ...current, documents: [] }))}
              >
                Clear
              </Button>
            </div>
          </div>

          <div className="max-h-48 overflow-y-auto rounded-lg border border-line bg-surface divide-y divide-line">
            {choices
              .filter((doc) => !docSearch.trim() || (doc.filename || "").toLowerCase().includes(docSearch.trim().toLowerCase()))
              .map((doc) => {
                const checked = draft.documents.some((d) => d.id === doc.id);
                const disabled = !checked && draft.documents.length >= 30;
                return (
                  <label
                    key={doc.id}
                    className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-subtle ${disabled ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => {
                        setDraft((current) => {
                          if (checked) {
                            return { ...current, documents: current.documents.filter((d) => d.id !== doc.id) };
                          }
                          if (current.documents.length >= 30) return current;
                          return { ...current, documents: [...current.documents, doc] };
                        });
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-content">{doc.filename}</span>
                    {doc.department_name && <span className="shrink-0 text-[11px] text-muted">{doc.department_name}</span>}
                  </label>
                );
              })}
          </div>

          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Attached sources</span>
            <span className="font-mono tabular-nums">{draft.documents.length} / 30</span>
          </div>

          {draft.documents.length ? (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {draft.documents.map(({ id, filename }) => (
                <li className="flex items-center justify-between gap-2 px-3 py-2 text-xs" key={id}>
                  <span className="flex min-w-0 items-center gap-2 text-content">
                    <FileText className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                    <span className="min-w-0 truncate font-mono">{filename}</span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={"Remove " + filename}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        documents: current.documents.filter((doc) => doc.id !== id),
                      }))
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
              Add at least one indexed document to ground this assistant.
            </p>
          )}
        </div>

        {error && <StatusBanner tone="error" message={error} />}

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <Button type="submit" disabled={busy || !draft.documents.length}>
            {busy ? "Saving…" : "Save assistant"}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AssistantQuestion({ assistant, threadId, onSelectThread }) {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [excerpt, setExcerpt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refreshConversations() {
    try {
      const data = await apiFetch("/ai/conversations?assistant_id=" + encodeURIComponent(assistant.id));
      setConversations(data.conversations || []);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    refreshConversations();
  }, [assistant.id]);

  useEffect(() => {
    if (!threadId) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoadingHistory(true);
    apiFetch("/ai/history?conversation_id=" + encodeURIComponent(threadId))
      .then((data) => {
        if (!active) return;
        setMessages((data.entries || []).map((entry) => ({
          id: entry.id,
          query: entry.query,
          result: entry.result,
        })));
      })
      .catch((failure) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoadingHistory(false); });
    return () => { active = false; };
  }, [threadId]);

  async function ask(event) {
    event.preventDefault();
    const submitted = question.trim();
    if (!submitted) return;
    setBusy(true);
    setError("");
    setExcerpt(null);
    try {
      const response = await apiFetch("/ai/ask", {
        method: "POST",
        body: JSON.stringify({
          query: submitted,
          request_id: crypto.randomUUID(),
          ...(threadId && { conversation_id: threadId }),
          assistant_id: assistant.id,
        }),
      });
      setMessages((current) => [...current, { id: response.history_id, query: submitted, result: response }]);
      setQuestion("");
      if (!threadId && response.conversation_id) {
        onSelectThread(response.conversation_id);
      }
      refreshConversations();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <Card className="flex flex-col gap-2 p-3">
        <Button size="sm" variant="secondary" onClick={() => onSelectThread("")}>
          <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          New chat
        </Button>
        <div className="mt-1 space-y-1">
          <p className="px-2 text-[11px] font-medium uppercase tracking-wide text-muted">Chat history</p>
          {conversations.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted">No chats yet.</p>
          ) : (
            conversations.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelectThread(conv.id)}
                className={`block w-full truncate rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                  conv.id === threadId ? "bg-subtle font-medium text-content" : "text-secondary hover:bg-subtle/60"
                }`}
              >
                {conv.title || "Untitled chat"}
              </button>
            ))
          )}
        </div>
      </Card>

      <div className="min-w-0 space-y-4">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-rail px-5 py-4">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-content">
                <Bot className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-content">{assistant.name}</h2>
                {assistant.instructions && (
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-secondary">
                    {assistant.instructions}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">{assistant.model === "fallback" ? "Fallback model" : "Default model"}</Badge>
              <Badge tone="neutral">
                {assistant.documents?.length || 0} {assistant.documents?.length === 1 ? "source" : "sources"}
              </Badge>
            </div>
          </div>
          <form className="space-y-3 p-5" onSubmit={ask}>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              Ask {assistant.name}
              <textarea
                className="form-control min-h-24 w-full resize-y"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                maxLength={2000}
                required
                rows={3}
                placeholder="Ask a question grounded in this assistant's documents…"
              />
            </label>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-muted">
                Answers stay strictly within your document access scope.
              </span>
              <Button type="submit" disabled={busy || !question.trim()}>
                <MessageSquare className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                {busy ? "Searching…" : "Ask assistant"}
              </Button>
            </div>
          </form>
        </Card>

        {error && <StatusBanner tone="error" message={error} />}
        {loadingHistory && <p className="text-xs text-muted" role="status">Loading conversation…</p>}

        {messages.map((turn) => (
          <div key={turn.id} className="space-y-2">
            <p className="rounded-lg border border-line bg-rail px-4 py-2 text-sm text-content">{turn.query}</p>
            <AnswerResult
              result={turn.result}
              question={turn.query}
              historyId={turn.id}
              onSelectSource={(source) => setExcerpt(source)}
            />
          </div>
        ))}

        {excerpt && (
          <TextPreviewModal
            filename={excerpt.filename}
            page={excerpt.page}
            excerpt={excerpt.excerpt}
            onClose={() => setExcerpt(null)}
          />
        )}
      </div>
    </div>
  );
}

export default function TeamAssistants() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [library, setLibrary] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function refresh() {
    setLibrary(await apiFetch(assistantsPath));
  }

  useEffect(() => {
    refresh().catch((failure) => setError(failure.message));
  }, []);

  const assistant = library?.assistants.find(({ id }) => id === searchParams.get("id"));
  function choose(id) {
    setConfirmDelete(false);
    setEditing(null);
    setSearchParams(id ? { id } : {});
  }

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await apiFetch(assistantsPath + "/" + encodeURIComponent(assistant.id), { method: "DELETE" });
      choose("");
      await refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-5xl">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Team Assistants</h1>
          <p className="text-sm text-secondary">
            Build and query specialized assistants grounded in curated sets of indexed documents.
          </p>
        </div>
        {library?.can_manage && !editing && (
          <Button size="sm" onClick={() => setEditing(emptyAssistant)}>
            <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            New assistant
          </Button>
        )}
      </header>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}

      {library && (
        <Card className="p-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <Select
                label="Assistant"
                id="team-assistant"
                value={assistant?.id || ""}
                onChange={(event) => choose(event.target.value)}
              >
                <option value="">Select an assistant</option>
                {library.assistants.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
            {assistant?.can_edit && (
              <Button variant="secondary" onClick={() => setEditing(assistant)}>
                <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                Edit
              </Button>
            )}
            {assistant && library.can_manage && (
              <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                Delete
              </Button>
            )}
          </div>
        </Card>
      )}

      {confirmDelete && assistant && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-danger/30 bg-danger/5 p-4 text-sm">
          <span className="text-content">
            Delete <strong>{assistant.name}</strong>? This removes the assistant configuration.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="danger" size="sm" onClick={remove} disabled={deleting}>
              Delete assistant
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Cancel
            </Button>
          </div>
        </Card>
      )}

      {editing ? (
        <AssistantEditor
          key={editing.id || "new"}
          assistant={editing}
          onCancel={() => setEditing(null)}
          onSave={async (id) => {
            await refresh();
            choose(id);
          }}
        />
      ) : assistant ? (
        <AssistantQuestion
          key={assistant.id}
          assistant={assistant}
          threadId={searchParams.get("thread") || ""}
          onSelectThread={(thread) => {
            const next = { id: assistant.id };
            if (thread) next.thread = thread;
            setSearchParams(next);
          }}
        />
      ) : library && library.assistants.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {library.assistants.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => choose(item.id)}
              className="group flex flex-col items-start rounded-xl border border-line bg-surface p-4 text-left shadow-[0_1px_2px_rgb(0_0_0/4%)] transition-colors hover:border-control hover:bg-rail/60"
            >
              <span className="flex size-8 items-center justify-center rounded-lg border border-line bg-rail text-content">
                <Bot className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="mt-3 text-sm font-semibold text-content">{item.name}</span>
              <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-secondary">
                {item.instructions || "No description provided."}
              </span>
              <span className="mt-3 font-mono text-[11px] text-muted">
                {item.documents?.length || 0} {item.documents?.length === 1 ? "source" : "sources"} ·{" "}
                {item.model === "fallback" ? "fallback" : "default"}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {library && !library.assistants.length && !editing && (
        <Card className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full border border-line bg-rail text-muted">
            <Bot className="size-5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-content">No assistants available</p>
          <p className="max-w-sm text-xs text-muted">
            {library.can_manage
              ? "Create your first team assistant to package instructions with curated indexed sources."
              : "Ask a workspace administrator to share an assistant with your team."}
          </p>
        </Card>
      )}
    </PageTransition>
  );
}
