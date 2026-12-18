export default function CitationTab({ source, index, onPreview, onTextPreview, onVisualPreview }) {
  const isPdf = source.filename?.toLowerCase().endsWith(".pdf");
  const isVisual = source.type === "visual";
  const isWorksheet = /\.(xlsx|csv)$/i.test(source.filename || "");
  const location = source.page == null
    ? source.sheet_name
    : isWorksheet
      ? [source.sheet_name, source.cell_range || (source.page == null ? null : "Row " + source.page)].filter(Boolean).join(" · ")
      : "p." + source.page;

  function handleCitationClick() {
    if (isVisual) {
      // Show the rendered page image (ColPali visual pipeline)
      if (onVisualPreview) onVisualPreview(source);
      else if (onPreview && source.document_id)
        onPreview(source.document_id, source.filename, source.page, source.version_number);
      return;
    }
    if (isPdf) {
      if (source.document_id && onPreview)
        onPreview(source.document_id, source.filename, source.page, source.version_number);
      return;
    }
    if (source.excerpt && onTextPreview)
      onTextPreview(source.filename, source.page, source.excerpt);
  }

  return (
    <div className="min-w-0 rounded-md border border-line bg-background px-3 py-2">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-xs">
          <span className="source-label shrink-0">
            [SOURCE {index}]
          </span>
          <span className="min-w-0 truncate font-mono text-content">
            {source.filename}
            {source.version_number && <span className="text-muted"> &middot; Version {source.version_number}</span>}
            {location && <span className="text-muted"> &middot; {location}</span>}
          </span>
          <span className="ml-auto shrink-0 text-muted transition-transform duration-150 motion-safe:group-open:rotate-180">
            &#x25BE;
          </span>
        </summary>
        <div className="mt-2 border-t border-line pt-2">
          <p className="font-mono text-xs leading-relaxed wrap-anywhere text-muted">
            {source.excerpt}
          </p>
        </div>
      </details>
      {isVisual && source.document_id ? (
          <button
            type="button"
            onClick={handleCitationClick}
            className="mt-2 text-left text-xs font-medium text-accent underline underline-offset-2"
          >
            View page image (p. {source.page || 1})
          </button>
      ) : isPdf && source.document_id && onPreview ? (
          <button
            type="button"
            onClick={handleCitationClick}
            className="mt-2 text-left text-xs font-medium text-accent underline underline-offset-2"
          >
            Preview PDF at page {source.page || 1}
          </button>
      ) : isPdf ? (
        <p className="mt-2 text-xs text-muted">
          PDF preview unavailable. Re-upload this PDF to enable preview.
        </p>
      ) : source.excerpt && onTextPreview ? (
        <button
          type="button"
          onClick={handleCitationClick}
          className="mt-2 text-left text-xs font-medium text-accent underline underline-offset-2"
        >
          View full excerpt
        </button>
      ) : null}
    </div>
  );
}
