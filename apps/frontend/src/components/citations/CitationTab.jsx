import { ChevronRight, Eye, FileText, ScanSearch } from "lucide-react";

export default function CitationTab({
  source,
  index,
  isSelected = false,
  onSelect,
  onPreview,
  onTextPreview,
  onVisualPreview,
}) {
  const isPdf = source.filename?.toLowerCase().endsWith(".pdf");
  const isVisual = source.type === "visual";
  const hasCoordinates =
    Array.isArray(source.coordinates) &&
    source.coordinates.length === 4 &&
    source.coordinates.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) &&
    source.coordinates[2] > source.coordinates[0] &&
    source.coordinates[3] > source.coordinates[1];
  const isWorksheet = /\.(xlsx|csv)$/i.test(source.filename || "");
  const location =
    source.page == null
      ? source.sheet_name
      : isWorksheet
        ? [source.sheet_name, source.cell_range || `Row ${source.page}`]
            .filter(Boolean)
            .join(" · ")
        : /\.pptx$/i.test(source.filename) ? `Slide ${source.page}`
          : /\.(md|markdown)$/i.test(source.filename) ? `Line ${source.page}`
            : `p.${source.page}`;

  function handleOpen() {
    if (onSelect) {
      onSelect(source, index);
      return;
    }
    if (isVisual) {
      if (onVisualPreview) onVisualPreview(source);
      else if (onPreview && source.document_id) {
        onPreview(source.document_id, source.filename, source.page, source.version_number);
      }
      return;
    }
    if (isPdf) {
      if (hasCoordinates && onVisualPreview) {
        onVisualPreview(source);
        return;
      }
      if (source.document_id && onPreview) {
        onPreview(source.document_id, source.filename, source.page, source.version_number);
      }
      return;
    }
    if (source.excerpt && onTextPreview) {
      onTextPreview(source.filename, source.page, source.excerpt);
    }
  }

  return (
    <button
      type="button"
      onClick={handleOpen}
      className={`group flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
        isSelected
          ? "border-accent/40 bg-accent-subtle"
          : "border-line bg-rail hover:border-control hover:bg-subtle"
      }`}
    >
      <span className="source-label shrink-0">[{index}]</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-xs font-medium text-content">
          {source.filename}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          {source.version_num != null ? <span>v{source.version_num}</span> :
            source.version_number != null && <span>Edition {source.version_number}</span>}
          {location && <span>{(source.version_num ?? source.version_number) != null ? `· ${location}` : location}</span>}
          {isVisual && (
            <span className="inline-flex items-center gap-0.5 text-success">
              · <Eye className="size-3" strokeWidth={1.75} aria-hidden="true" /> visual
            </span>
          )}
        </p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted group-hover:text-content">
        {hasCoordinates ? (
          <ScanSearch className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        )}
        <ChevronRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      </span>
    </button>
  );
}
