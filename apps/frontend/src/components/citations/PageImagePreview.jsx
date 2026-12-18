import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect, useState } from "react";
import { getPageImage } from "../../lib/apiClient";

/**
 * Full-screen modal that shows a rendered citation page and optional source highlight.
 * Fetches the JPEG from the backend and displays it.
 *
 * Props:
 *   citation  - { document_id, filename, page | page_num, coordinates? }
 *   onClose   - callback to dismiss the modal
 */
export default function PageImagePreview({ citation, onClose }) {
  const pageNum = citation.page ?? citation.page_num ?? 1;
  const coordinates = Array.isArray(citation.coordinates) && citation.coordinates.length === 4
    && citation.coordinates.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
    && citation.coordinates[2] > citation.coordinates[0] && citation.coordinates[3] > citation.coordinates[1]
    ? citation.coordinates : null;
  const [imageUrl, setImageUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl;

    getPageImage(citation.document_id, pageNum, citation.version_number)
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
  }, [citation.document_id, citation.version_number, pageNum]);

  useEffect(() => {
    function closeOnEscape(event) {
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
        aria-label={`Citation page preview: ${citation.filename}`}
        className="flex max-h-[calc(100dvh-3rem)] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-line bg-surface"
      >
        {/* ---- header ---- */}
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-medium text-content">
              {citation.filename}
            </h2>
            <p className="text-xs text-muted">
              Page {pageNum}{coordinates ? " · Source region highlighted" : citation.type === "visual" ? " · Retrieved visually (ColPali)" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close visual citation preview"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-subtle hover:text-content"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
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
            <div className="relative mx-auto w-fit max-w-full">
              <img src={imageUrl} alt={`Page ${pageNum} of ${citation.filename}`}
                className="block max-h-[calc(100dvh-14rem)] max-w-full rounded border border-line object-contain" />
              {coordinates && <span aria-label="Highlighted source region"
                className="pointer-events-none absolute border-2 border-amber-500 bg-amber-300/30 shadow-[0_0_0_9999px_rgba(15,23,42,0.12)]"
                style={{ left: `${coordinates[0] * 100}%`, top: `${coordinates[1] * 100}%`,
                  width: `${(coordinates[2] - coordinates[0]) * 100}%`,
                  height: `${(coordinates[3] - coordinates[1]) * 100}%` }} />}
            </div>
          )}
        </div>

        {/* ---- footer ---- */}
        <footer className="border-t border-line px-4 py-2 text-center">
          <p className="text-xs text-muted">
            {coordinates ? "Citation region from extracted PDF text" : citation.type === "visual" ? "This page was retrieved by analyzing its visual content" : `PDF page ${pageNum}`}
          </p>
        </footer>
      </section>
    </ModalBackdrop>
  );
}

