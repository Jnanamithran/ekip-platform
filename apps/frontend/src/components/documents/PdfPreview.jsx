import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect, useState } from "react";
import { getPdfPreview } from "../../lib/apiClient";

export default function PdfPreview({ documentId, filename, page = 1, versionNumber, onClose }) {
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    let active = true;
    let objectUrl;

    getPdfPreview(documentId, versionNumber)
      .then((file) => {
        if (!active) return;
        if (!(file instanceof Blob)) {
          setPreview({ documentId, versionNumber, pages: file.pages || [] });
          return;
        }
        objectUrl = URL.createObjectURL(file);
        setPreview({ documentId, versionNumber, url: objectUrl });
      })
      .catch((loadError) => {
        if (active) setPreview({ documentId, versionNumber, error: loadError.message });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId, versionNumber]);

  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const targetPage = Number.isInteger(page) && page > 0 ? page : 1;
  const currentPreview = preview?.documentId === documentId && preview.versionNumber === versionNumber
    ? preview : null;

  return (
    <ModalBackdrop
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`PDF preview: ${filename}`}
        className="flex h-[calc(100dvh-3rem)] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-line bg-surface"
      >
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-medium text-content">{filename}</h2>
            <p className="text-xs text-muted">Page {targetPage}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF preview"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-subtle hover:text-content"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
        {currentPreview?.error ? (
          <p role="alert" className="m-auto max-w-lg p-6 text-center text-sm text-danger">
            {currentPreview.error}
          </p>
        ) : currentPreview?.pages ? (
          <div className="flex-1 overflow-auto p-5">
            <p className="mb-3 text-xs text-muted">Text preview with personal data masked</p>
            <pre className="whitespace-pre-wrap break-words font-sans text-sm text-content">
              {currentPreview.pages.find((item) => item.page_num === targetPage)?.text ||
                "This page has no extractable text."}
            </pre>
          </div>
        ) : currentPreview?.url ? (
          <iframe
            title={`PDF preview: ${filename}, page ${targetPage}`}
            src={`${currentPreview.url}#page=${targetPage}`}
            className="h-full w-full flex-1 bg-subtle"
          />
        ) : (
          <p role="status" className="m-auto p-6 text-sm text-muted">Loading PDF preview…</p>
        )}
      </section>
    </ModalBackdrop>
  );
}
