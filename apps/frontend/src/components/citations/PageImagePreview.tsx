import type { Citation } from "./citationTypes";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect, useState } from "react";
import { getPageImage } from "../../lib/apiClient";

/**
 * Full-screen modal that shows the rendered page image for a visual citation
 * (ColPali pipeline). Fetches the JPEG from the backend and displays it.
 *
 * Props:
 *   citation  - { document_id, filename, page | page_num, type: "visual" }
 *   onClose   - callback to dismiss the modal
 */
export default function PageImagePreview({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  const pageNum = citation.page ?? citation.page_num ?? 1;
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;

    getPageImage(citation.document_id, pageNum)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err.message);
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [citation.document_id, pageNum]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <ModalBackdrop
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Visual citation preview: ${citation.filename}`}
        className="flex max-h-[calc(100dvh-3rem)] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-line bg-surface"
      >
        {/* ---- header ---- */}
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-medium text-content">
              {citation.filename}
            </h2>
            <p className="text-xs text-muted">
              Page {pageNum} · Retrieved visually (ColPali)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close visual citation preview"
            className="size-10 shrink-0 rounded-md border border-line text-lg text-muted hover:bg-subtle hover:text-content"
          >
            &#x2715;
          </button>
        </header>

        {/* ---- body ---- */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="h-64 animate-pulse rounded bg-subtle" />
          ) : error ? (
            <p role="alert" className="text-center text-sm text-danger">
              {error}
            </p>
          ) : (
            <img
              src={imageUrl!}
              alt={`Page ${pageNum} of ${citation.filename}`}
              className="w-full rounded border border-line"
            />
          )}
        </div>

        {/* ---- footer ---- */}
        <footer className="border-t border-line px-4 py-2 text-center">
          <p className="text-xs text-muted">
            This page was retrieved by analyzing its visual content
          </p>
        </footer>
      </section>
    </ModalBackdrop>
  );
}

