import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect, useState } from "react";
import { apiFetch, getExtractedDocumentPreview, getPdfPreview } from "../../lib/apiClient";
import Button from "../ui/Button";

export default function DocumentPreview({ documentId, filename, fileType, onClose }) {
  const [preview, setPreview] = useState(null);
  const [follow, setFollow] = useState({});
  const isPdf = fileType?.toLowerCase() === "pdf";

  useEffect(() => {
    let active = true;
    let objectUrl;

    const loadPreview = isPdf
      ? getPdfPreview(documentId).then((file) => {
          if (!active || !(file instanceof Blob)) return file;
          objectUrl = URL.createObjectURL(file);
          return { url: objectUrl };
        })
      : getExtractedDocumentPreview(documentId);

    loadPreview
      .then((result) => {
        if (active) setPreview(result);
      })
      .catch((error) => {
        if (active) setPreview({ error: error.message });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId, isPdf]);

  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  async function followDocument() {
    setFollow({ id: documentId, pending: true });
    try {
      await apiFetch("/ai/subscriptions", {
        method: "POST",
        body: JSON.stringify({ kind: "document", target: documentId }),
      });
      setFollow({ id: documentId, active: true });
      window.dispatchEvent(new Event("knowledge-subscriptions-updated"));
    } catch (error) {
      setFollow({ id: documentId, error: error.message });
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
        aria-label={`Document preview: ${filename}`}
        className="flex h-[calc(100dvh-3rem)] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-line bg-surface"
      >
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-medium text-content">{filename}</h2>
            <p className="text-xs uppercase text-muted">{fileType} preview</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(preview?.url || preview?.pages) && (
              <Button size="sm" variant="secondary" onClick={followDocument}
                disabled={follow.id === documentId && (follow.pending || follow.active)}>
                {follow.id === documentId && follow.active ? "Following" : "Follow document"}
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document preview"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-subtle hover:text-content"
            >
              <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>
        {follow.id === documentId && follow.error && (
          <p role="alert" className="px-4 py-2 text-sm text-danger">{follow.error}</p>
        )}
        {preview?.error ? (
          <p role="alert" className="m-auto max-w-lg p-6 text-center text-sm text-danger">
            {preview.error}
          </p>
        ) : isPdf && preview?.url ? (
          <iframe
            title={`PDF preview: ${filename}`}
            src={preview.url}
            className="h-full w-full flex-1 bg-subtle"
          />
        ) : preview?.pages ? (
          <div className="flex-1 overflow-auto p-5">
            {preview.warning && (
              <p className="mb-4 rounded border border-line bg-surface p-3 text-sm text-muted">
                {preview.warning}
              </p>
            )}
            {preview.pages.length ? (
              <div className="mx-auto flex max-w-4xl flex-col gap-4">
                {preview.pages.map((page, index) => (
                  <section
                    key={`${page.page_num}-${index}`}
                    className="rounded-md border border-line bg-surface p-4"
                  >
                    {preview.pages.length > 1 && (
                      <h3 className="mb-2 text-xs font-semibold text-muted">
                        {fileType?.toLowerCase() === "xlsx" || fileType?.toLowerCase() === "csv" ? "Row" : fileType === "pptx" ? "Slide" : fileType === "md" ? "Line" : "Section"} {page.page_num}
                      </h3>
                    )}
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-content">
                      {page.text}
                    </pre>
                  </section>
                ))}
              </div>
            ) : (
              <p className="text-center text-sm text-muted">This document has no previewable text.</p>
            )}
          </div>
        ) : (
          <p role="status" className="m-auto p-6 text-sm text-muted">
            Loading document preview…
          </p>
        )}
      </section>
    </ModalBackdrop>
  );
}
