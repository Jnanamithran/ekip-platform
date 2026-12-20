import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch, getDocumentsPage } from "../lib/apiClient";
import AnswerResult from "../components/citations/AnswerResult";
import TextPreviewModal from "../components/citations/TextPreviewModal";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadDocuments(next) {
    try {
      const page = await getDocumentsPage(next, { status: "Indexed", limit: 100 });
      setChoices((current) => next ? [...current, ...page.documents] : page.documents);
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(failure.message);
    }
  }

  useEffect(() => { loadDocuments(); }, []);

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
    <Card className="p-5">
      <form className="space-y-3" onSubmit={save}>
        <label className="block text-sm">Name
          <input className="form-control mt-1 w-full" name="name" value={draft.name} onChange={change} maxLength={80} required />
        </label>
        <label className="block text-sm">Instructions
          <textarea className="form-control mt-1 w-full" name="instructions" value={draft.instructions} onChange={change}
            maxLength={1600} rows={4} required />
        </label>
        <Select label="Model" id="assistant-model" name="model" value={draft.model} onChange={change}>
          <option value="default">Deployment default</option>
          <option value="fallback">Deployment fallback</option>
        </Select>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Select label="Indexed documents" id="assistant-document" value={file} onChange={(event) => setFile(event.target.value)}>
              <option value="">Select a source</option>
              {choices.filter(({ id }) => !draft.documents.some((doc) => doc.id === id)).map(({ id, filename, department_name }) =>
                <option value={id} key={id}>{filename}{department_name ? " · " + department_name : ""}</option>)}
            </Select>
          </div>
          <Button type="button" variant="secondary" disabled={!file || draft.documents.length >= 30} onClick={() => {
            const selected = choices.find(({ id }) => id === file);
            if (selected) setDraft((current) => ({ ...current, documents: [...current.documents, selected] }));
            setFile("");
          }}>Add source</Button>
          {cursor && <Button type="button" variant="secondary" onClick={() => loadDocuments(cursor)}>Load more</Button>}
        </div>
        <ul className="space-y-1 text-sm">
          {draft.documents.map(({ id, filename }) => (
            <li className="flex items-center justify-between gap-2" key={id}>
              <span className="min-w-0 break-words">{filename}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={"Remove " + filename}
                onClick={() => setDraft((current) => ({ ...current, documents: current.documents.filter((doc) => doc.id !== id) }))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {error && <StatusBanner tone="error" message={error} />}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !draft.documents.length}>{busy ? "Saving…" : "Save assistant"}</Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

function AssistantQuestion({ assistant }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [excerpt, setExcerpt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function ask(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setExcerpt(null);
    try {
      const response = await apiFetch("/ai/ask", {
        method: "POST",
        body: JSON.stringify({
          query: question,
          request_id: crypto.randomUUID(),
          conversation_id: answer?.conversation_id,
          assistant_id: assistant.id,
        }),
      });
      setAnswer(response);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card className="p-4">
        <form className="space-y-3" onSubmit={ask}>
          <label className="block text-sm">Ask {assistant.name}
            <textarea className="form-control mt-1 w-full" value={question} onChange={(event) => setQuestion(event.target.value)}
              maxLength={2000} required rows={3} />
          </label>
          <Button type="submit" disabled={busy || !question.trim()}>{busy ? "Searching…" : "Ask assistant"}</Button>
        </form>
      </Card>
      {error && <StatusBanner tone="error" message={error} />}
      {answer && (
        <>
          <AnswerResult key={answer.history_id} result={answer} historyId={answer.history_id}
            onSelectSource={(source) => setExcerpt(source)} />
          <Link className="text-sm text-accent underline" to={"/app/ask?thread=" + encodeURIComponent(answer.conversation_id)}>
            Open conversation
          </Link>
        </>
      )}
      {excerpt && <TextPreviewModal filename={excerpt.filename} page={excerpt.page} excerpt={excerpt.excerpt}
        onClose={() => setExcerpt(null)} />}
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

  useEffect(() => { refresh().catch((failure) => setError(failure.message)); }, []);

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
    <main className="mx-auto max-w-4xl space-y-4 p-5 sm:p-8">
      <h1 className="text-2xl font-semibold">Team Assistants</h1>
      {error && <StatusBanner tone="error" message={error} />}
      {library && <div className="flex flex-wrap items-end gap-2">
        <Select label="Assistant" id="team-assistant" value={assistant?.id || ""} onChange={(event) => choose(event.target.value)}>
          <option value="">Select an assistant</option>
          {library.assistants.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </Select>
        {library.can_manage && <Button variant="secondary" onClick={() => setEditing(emptyAssistant)}>New assistant</Button>}
        {assistant?.can_edit && <Button variant="secondary" onClick={() => setEditing(assistant)}>Edit</Button>}
        {assistant && library.can_manage && <Button variant="ghost" onClick={() => setConfirmDelete(true)}>Delete</Button>}
      </div>}
      {confirmDelete && assistant && (
        <Card className="flex flex-wrap items-center gap-2 p-3 text-sm">
          Delete {assistant.name}?
          <Button variant="danger" onClick={remove} disabled={deleting}>Delete assistant</Button>
          <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={deleting}>Cancel</Button>
        </Card>
      )}
      {editing ? <AssistantEditor key={editing.id || "new"} assistant={editing} onCancel={() => setEditing(null)} onSave={async (id) => {
        await refresh();
        choose(id);
      }} /> : assistant ? <AssistantQuestion key={assistant.id} assistant={assistant} /> : null}
      {library && !library.assistants.length && !editing && <p className="text-sm text-muted">No assistants available.</p>}
    </main>
  );
}
