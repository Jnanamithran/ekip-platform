import { useEffect, useRef, useState } from "react";
import { getDocumentVersions, setDocumentSupersedes } from "../../lib/apiClient";
import Button from "../ui/Button";

export default function DocumentVersions({ document, options, canEdit, onClose }) {
  const dialog = useRef(null);
  const [versions, setVersions] = useState(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    let mounted = true;
    getDocumentVersions(document.id)
      .then((data) => { if (mounted) setVersions(data.versions); })
      .catch((failure) => { if (mounted) setError(failure.message); });
    return () => { mounted = false; element.close(); };
  }, [document.id]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await setDocumentSupersedes(document.id, target === "remove" ? null : target);
      setVersions((await getDocumentVersions(document.id)).versions);
      setTarget("");
    } catch (failure) {
      setError(failure.message || "Could not save supersession");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="document-versions-title"
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border border-line bg-background p-6 text-content backdrop:bg-overlay"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="document-versions-title" className="text-lg font-semibold">Versions</h2>
          <p className="break-all font-mono text-xs text-muted">{document.filename}</p>
        </div>
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
      </div>
      {!versions && !error && <p className="mt-4 text-sm text-muted">Loading versions…</p>}
      {versions?.length === 0 && <p className="mt-4 text-sm text-muted">No published versions yet.</p>}
      {versions?.length > 0 && (
        <ol className="mt-4 max-h-56 space-y-2 overflow-y-auto">
          {versions.map((version, index) => (
            <li key={version.id} className="rounded-md border border-line px-3 py-2 text-sm">
              <p className="font-medium">Version {version.number}{index === 0 ? " · Current" : ""}</p>
              <p className="text-xs text-muted">{new Date(version.published_at).toLocaleString()}</p>
              {version.supersedes && (
                <p className="mt-1 break-words text-xs text-muted">
                  Supersedes {version.supersedes.filename} · Version {version.supersedes.number}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {canEdit && versions?.length > 0 && (
        <form onSubmit={save} className="mt-4 flex flex-col gap-2">
          <label htmlFor="supersedes-document" className="text-sm font-medium">Supersedes</label>
          <select
            id="supersedes-document"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            className="w-full rounded-md border border-line bg-background px-3 py-2 text-sm"
          >
            <option value="">Choose an action</option>
            <option value="remove">Clear supersession</option>
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.filename} · Version {option.versionNumber} · {option.departmentName}
              </option>
            ))}
          </select>
          <Button type="submit" disabled={!target || saving}>{saving ? "Saving…" : "Save"}</Button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    </dialog>
  );
}
