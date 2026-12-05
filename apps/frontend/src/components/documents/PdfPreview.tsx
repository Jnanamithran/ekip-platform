import type { PdfPreviewTarget } from "../citations/citationTypes";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect, useState } from "react";
import { getPdfPreview } from "../../lib/apiClient";

interface Preview {
  documentId: string;
  url?: string;
  error?: string;
}

export default function PdfPreview({ documentId, filename, page = 1, onClose }: PdfPreviewTarget & { onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;

    getPdfPreview(documentId)
      .then((file) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(file);
        setPreview({ documentId, url: objectUrl });
      })
      .catch((loadError) => {
        if (active) setPreview({ documentId, error: loadError.message });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const targetPage = Number.isInteger(page) && page! > 0 ? page : 1;
  const currentPreview = preview?.documentId === documentId ? preview : null;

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
            className="size-10 shrink-0 rounded-md border border-line text-lg text-muted hover:bg-subtle hover:text-content"
          >
            ×
          </button>
        </header>
        {currentPreview?.error ? (
          <p role="alert" className="m-auto max-w-lg p-6 text-center text-sm text-danger">
            {currentPreview.error}
          </p>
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
