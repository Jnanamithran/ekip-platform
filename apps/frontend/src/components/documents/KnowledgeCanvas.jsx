import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiFetch } from "../../lib/apiClient";
import ModalBackdrop from "../motion/ModalBackdrop";
import Button from "../ui/Button";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";

const path = "/knowledge-pages";

export default function KnowledgeCanvas({ user, departments, roles, canManageAccess, onClose, onPublish }) {
  const [pages, setPages] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [page, setPage] = useState(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [department, setDepartment] = useState(() =>
    departments.find(({ id }) => id === user.department_id)?.id || departments[0]?.id || ""
  );
  const [selectedRoles, setSelectedRoles] = useState([user.role_id]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const dirty = page ? body !== page.body : Boolean(title || body);
  const allowedToLeave = () => !pending && (!dirty || window.confirm("Discard unsaved page edits?"));
  const roleOptions = roles.filter((role) => role.scope !== "department" || role.department_id === department);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(path, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setPages(result.pages);
          setCursor(result.next_cursor);
        }
      })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    function escape(event) {
      if (event.key === "Escape" && !pending && (!dirty || window.confirm("Discard unsaved page edits?"))) onClose();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [dirty, pending, onClose]);

  async function run(operation) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function reset() {
    if (!allowedToLeave()) return;
    setPage(null);
    setTitle("");
    setBody("");
    setError("");
    setNotice("");
  }

  function open(id) {
    if (!id || !allowedToLeave()) return;
    run(async () => {
      const saved = await apiFetch(path + "/" + encodeURIComponent(id));
      setPage(saved);
      setTitle(saved.title);
      setBody(saved.body);
    });
  }

  function save(event) {
    event.preventDefault();
    run(async () => {
      const saved = await apiFetch(page ? path + "/" + encodeURIComponent(page.id) : path, {
        method: page ? "PATCH" : "POST",
        body: JSON.stringify(page ? { revision: page.revision, body } : {
          title, body, department_id: department, role_ids: selectedRoles,
        }),
      });
      setPage(saved);
      setTitle(saved.title);
      setPages((items) => items.some((item) => item.id === saved.id) ? items : [saved, ...items]);
      setNotice("Draft saved.");
    });
  }

  function publish() {
    run(async () => {
      const result = await apiFetch(path + "/" + encodeURIComponent(page.id) + "/publish", {
        method: "POST", body: JSON.stringify({ revision: page.revision }),
      });
      setPage(result.page);
      setNotice(result.disposition === "unchanged" ? "This edition is already indexed." : "Edition queued for indexing.");
      onPublish();
    });
  }

  return (
    <ModalBackdrop onMouseDown={(event) => { if (event.currentTarget === event.target && allowedToLeave()) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="canvas-title"
        className="ml-auto flex max-h-full w-full max-w-2xl flex-col gap-4 overflow-auto rounded-lg border border-line bg-surface p-5">
        <header className="flex items-center justify-between gap-2">
          <h2 id="canvas-title" className="text-lg font-semibold text-content">Knowledge canvas</h2>
          <Button variant="ghost" size="icon" aria-label="Close canvas" onClick={() => { if (allowedToLeave()) onClose(); }}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </header>
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Saved pages" value={page?.id || ""} disabled={pending} onChange={(event) => open(event.target.value)}>
            <option value="">Choose a saved page</option>
            {pages.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
          </Select>
          <Button variant="secondary" type="button" disabled={pending} onClick={reset}>New page</Button>
          {cursor && <Button variant="ghost" type="button" disabled={pending} onClick={() => run(async () => {
            const result = await apiFetch(path + "?after=" + encodeURIComponent(cursor));
            setPages((items) => [...items, ...result.pages.filter((candidate) => !items.some((item) => item.id === candidate.id))]);
            setCursor(result.next_cursor);
          })}>Load more pages</Button>}
        </div>
        <form className="flex flex-col gap-3" onSubmit={save}>
          <label className="flex flex-col gap-1 text-sm text-content">
            Page title
            <input className="form-control" required maxLength={100} value={title} disabled={!!page || pending}
              onChange={(event) => setTitle(event.target.value)} />
          </label>
          {!page && (
            <Select label="Department" value={department} required disabled={pending} onChange={(event) => {
              setDepartment(event.target.value);
              setSelectedRoles([user.role_id]);
            }}>
              <option value="">Choose a department</option>
              {departments.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
            </Select>
          )}
          {!page && canManageAccess && roleOptions.length > 0 && (
            <fieldset className="flex flex-wrap gap-2 text-sm text-content" disabled={pending}>
              <legend className="mb-1">Published access</legend>
              {roleOptions.map((role) => (
                <label key={role.id} className="flex items-center gap-1">
                  <input type="checkbox" disabled={!user.is_owner && role.id === user.role_id}
                    checked={selectedRoles.includes(role.id)} onChange={(event) =>
                      setSelectedRoles((ids) => event.target.checked ? [...ids, role.id] : ids.filter((id) => id !== role.id))
                    } />
                  {role.name}
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex flex-col gap-1 text-sm text-content">
            Page content
            <textarea className="form-control min-h-56 resize-y" value={body} disabled={pending} maxLength={64000}
              onChange={(event) => setBody(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" type="submit" disabled={pending || !dirty || (!page && !department)}>
              Save draft
            </Button>
            <Button type="button" disabled={!page || dirty || !body.trim() || pending} onClick={publish}>
              Publish edition
            </Button>
          </div>
          {page?.published_revision && <p className="text-xs text-muted">Last submitted revision {page.published_revision}</p>}
        </form>
        {notice && <StatusBanner tone="success" message={notice} />}
        {error && <StatusBanner tone="error" message={error} />}
      </section>
    </ModalBackdrop>
  );
}
