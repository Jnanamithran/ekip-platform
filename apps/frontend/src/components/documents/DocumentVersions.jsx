import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { apiFetch, getDocumentVersions, setDocumentSupersedes } from "../../lib/apiClient";
import VerificationControl from "./VerificationControl";
import ModalBackdrop from "../motion/ModalBackdrop";
import Button from "../ui/Button";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";
import DocumentImpact from "./DocumentImpact";

export default function DocumentVersions({ document, options, canEdit, onClose }) {
  const [versions, setVersions] = useState(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [verification, setVerification] = useState(null);
  const verificationPath = "/knowledge/documents/" + encodeURIComponent(document.id) + "/verification";
  const [showImpact, setShowImpact] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(verificationPath, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setVerification(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [verificationPath]);

  useEffect(() => {
    let mounted = true;
    getDocumentVersions(document.id)
      .then((data) => {
        if (mounted) setVersions(data.versions);
      })
      .catch((failure) => {
        if (mounted) setError(failure.message);
      });
    return () => {
      mounted = false;
    };
  }, [document.id]);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
    <ModalBackdrop
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-versions-title"
        className="max-h-[90dvh] w-[min(32rem,calc(100%-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-content shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="document-versions-title" className="text-base font-semibold">
              Versions
            </h2>
            <p className="mt-0.5 break-all font-mono text-xs text-muted">{document.filename}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close versions"
            className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-content"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>

        {!versions && !error && <p className="mt-4 text-sm text-muted">Loading versions…</p>}
        {versions?.length === 0 && <p className="mt-4 text-sm text-muted">No published versions yet.</p>}
        {versions?.length > 0 && (
          <ol className="mt-4 max-h-56 space-y-2 overflow-y-auto">
            {versions.map((version, index) => (
              <li key={version.id} className="rounded-lg border border-line bg-rail px-3.5 py-2.5 text-sm">
                <p className="text-xs font-medium text-content">
                  Version {version.number}
                  {index === 0 ? " · Current" : ""}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  {new Date(version.published_at).toLocaleString()}
                </p>
                {version.supersedes && (
                  <p className="mt-1 break-words text-xs text-secondary">
                    Supersedes {version.supersedes.filename} · Version {version.supersedes.number}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}

        {verification && <VerificationControl key={document.id} path={verificationPath}
          initial={verification} canVerify={verification.can_verify} />}

        {versions?.length > 0 && (
          <div className="mt-3">
            <Button variant="secondary" size="sm" type="button" aria-expanded={showImpact}
              onClick={() => setShowImpact((current) => !current)}>
              {showImpact ? "Hide impact" : "Review impact"}
            </Button>
            {showImpact && <DocumentImpact documentId={document.id} />}
          </div>
        )}

        {canEdit && versions?.length > 0 && (
          <form onSubmit={save} className="mt-4 flex flex-col gap-2.5 border-t border-line pt-4">
            <Select
              id="supersedes-document"
              label="Supersedes"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              <option value="">Choose an action</option>
              <option value="remove">Clear supersession</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.filename} · Version {option.versionNumber} · {option.departmentName}
                </option>
              ))}
            </Select>
            <Button type="submit" size="sm" disabled={!target || saving} className="self-start">
              {saving ? "Saving…" : "Save"}
            </Button>
          </form>
        )}

        {error && <StatusBanner tone="error" message={error} className="mt-3" />}
      </section>
    </ModalBackdrop>
  );
}
