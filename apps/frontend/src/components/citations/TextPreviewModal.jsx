import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import { useEffect } from "react";

/**
 * Full-screen modal that shows a non-PDF citation's text excerpt.
 *
 * Props:
 *   filename  - display name shown in the header
 *   page      - optional page / sheet number
 *   excerpt   - the plain-text content to display
 *   onClose   - callback to dismiss the modal
 */
export default function TextPreviewModal({ filename, page, excerpt, onClose }) {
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
        aria-label={`Text preview: ${filename}`}
        className="flex max-h-[calc(100dvh-3rem)] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-line bg-surface"
      >
        {/* ---- header ---- */}
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-medium text-content">
              {filename}
            </h2>
            {page != null && (
              <p className="text-xs text-muted">Page {page}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close text preview"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-subtle hover:text-content"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>

        {/* ---- body ---- */}
        <div className="flex-1 overflow-y-auto p-5">
          {excerpt ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-content">
              {excerpt}
            </pre>
          ) : (
            <p className="text-sm text-muted">
              No text content available for this citation.
            </p>
          )}
        </div>
      </section>
    </ModalBackdrop>
  );
}
