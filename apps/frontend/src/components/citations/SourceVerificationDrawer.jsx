import { apiFetch } from "../../lib/apiClient";
import { useEffect, useState } from "react";
import {
  Eye,
  FileSpreadsheet,
  FileText,
  Maximize2,
  ScanSearch,
  X,
} from "lucide-react";
import { getPageImage } from "../../lib/apiClient";
import RelatedDocuments from "./RelatedDocuments";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import ModalBackdrop from "../motion/ModalBackdrop";

export default function SourceVerificationDrawer(props) {
  return (
    <ModalBackdrop drawer onClose={props.onClose}>
      <SourceVerificationContent {...props} />
    </ModalBackdrop>
  );
}

function isValidCoordinates(coords) {
  return (
    Array.isArray(coords) &&
    coords.length === 4 &&
    coords.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) &&
    coords[2] > coords[0] &&
    coords[3] > coords[1]
  );
}

function formatLocation(source) {
  const isWorksheet = /\.(xlsx|csv)$/i.test(source.filename || "");
  if (source.page == null) return source.sheet_name || null;
  if (isWorksheet) {
    return [source.sheet_name, source.cell_range || `Row ${source.page}`]
      .filter(Boolean)
      .join(" · ");
  }
  return `Page ${source.page}`;
}

function SourceVerificationContent({
  citation,
  onSelectSource,
  onClose,
  onExpandPdf,
  onExpandVisual,
}) {
  const source = citation?.source;
  const activeIndex = citation?.index;
  const allSources = citation?.allSources || [];

  const isPdf = source?.filename?.toLowerCase().endsWith(".pdf");
  const isVisual = source?.type === "visual";
  const isWorksheet = /\.(xlsx|csv)$/i.test(source?.filename || "");
  const pageNum = source?.page ?? source?.page_num ?? 1;
  const edition = source?.version_number ?? source?.version_num;
  const hasCoordinates = isValidCoordinates(source?.coordinates);
  const [access, setAccess] = useState(null);
  const sourceId = source?.document_id;
  const answerId = citation?.answerId;
  const accessKey = sourceId + ":" + (answerId || "");
  const allowed = access?.id === accessKey && Boolean(access?.meta);
  const canFetchPageImage = Boolean(allowed && access.meta.mayViewPersonalData && (isVisual || isPdf));

  useEffect(() => {
    if (!sourceId) return;
    const controller = new AbortController();
    const query = answerId ? "?answer=" + encodeURIComponent(answerId) : "";
    apiFetch("/ai/documents/" + encodeURIComponent(sourceId) + "/citation-access" + query, { signal: controller.signal })
      .then((meta) => { if (!controller.signal.aborted) setAccess({ id: accessKey, meta }); })
      .catch((error) => { if (!controller.signal.aborted) setAccess({ id: accessKey, error: error.message }); });
    return () => controller.abort();
  }, [sourceId, accessKey, answerId]);

  const [imageState, setImageState] = useState({ key: "", url: null, loading: false, error: "" });
  const requestKey = canFetchPageImage
    ? `${source.document_id}:${pageNum}:${edition ?? ""}`
    : "";

  useEffect(() => {
    if (!requestKey || !source?.document_id) return undefined;
    let active = true;
    let objectUrl;
    getPageImage(source.document_id, pageNum, edition)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setImageState({ key: requestKey, url: objectUrl, loading: false, error: "" });
      })
      .catch((err) => {
        if (active) {
          setImageState({
            key: requestKey,
            url: null,
            loading: false,
            error: err.message || "Preview image unavailable.",
          });
        }
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requestKey, source?.document_id, edition, pageNum]);

  if (!source) return null;
  if (!allowed) {
    return (
      <aside aria-label="Source verification" className="w-[min(360px,100vw)] shrink-0 border-l border-line bg-rail p-4">
        <div className="flex items-center justify-between">
          <h2>Source verification</h2><Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
        <p className="mt-3 text-sm text-secondary" role="status">
          {access?.id === accessKey && access.error ? access.error : "Checking access?"}
        </p>
      </aside>
    );
  }

  const location = formatLocation(source);
  const currentImg = imageState.key === requestKey ? imageState : { url: null, loading: canFetchPageImage, error: "" };
  const FileIcon = isWorksheet ? FileSpreadsheet : FileText;

  return (
    <aside
      aria-label="Source verification"
      className="flex h-full w-full max-w-sm flex-col border-l border-line bg-rail"
    >
      {/* Header */}
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <div className="flex items-center gap-2">
          <ScanSearch className="size-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
          <h2 className="font-display text-sm font-semibold text-content">
            Source verification
          </h2>
          {activeIndex != null && (
            <span className="source-label">[{activeIndex}]</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source verification drawer"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-subtle hover:text-content"
        >
          <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* Multi-citation switcher */}
      {allSources.length > 1 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-4 py-2">
          <span className="text-[11px] font-medium text-muted">Citations:</span>
          {allSources.map((item, idx) => {
            const num = item.source_num ?? idx + 1;
            const isCurrent = item.id === source.id || num === activeIndex;
            return (
              <button
                key={item.id ?? num}
                type="button"
                onClick={() => onSelectSource?.(item, num)}
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  isCurrent
                    ? "border-accent/40 bg-accent-subtle text-accent"
                    : "border-line bg-surface text-secondary hover:border-control hover:text-content"
                }`}
              >
                [{num}]
              </button>
            );
          })}
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {source.document_id && <RelatedDocuments key={source.document_id} documentId={source.document_id} />}
        {/* Document Metadata */}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-line bg-subtle text-secondary">
              <FileIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-xs font-medium wrap-anywhere text-content">
                {source.filename}
              </p>
              <p className="text-xs text-secondary">{access.meta.department}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge tone="neutral">Access confirmed</Badge>
                {access.meta.supersedes && <Badge tone="neutral">Edition {access.meta.edition} supersedes {access.meta.supersedes}</Badge>}
                {source.version_num != null && <Badge tone="neutral">Version {source.version_num}</Badge>}
                {source.version_number != null && (
                  <Badge tone="neutral">Edition v{source.version_number}</Badge>
                )}
                {location && <Badge tone="accent">{location}</Badge>}
                {isVisual && (
                  <Badge tone="success">
                    <Eye className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    ColPali visual
                  </Badge>
                )}
                {hasCoordinates && (
                  <Badge tone="warning">Region matched</Badge>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Highlighted Source Excerpt */}
        {source.excerpt && (access.meta.mayViewPersonalData || source.pii_masked) && (
          <section aria-label="Highlighted source excerpt" className="space-y-1.5">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Source excerpt
            </h3>
            <div className="rounded-xl border border-line border-l-2 border-l-accent bg-surface p-3.5">
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere text-content">
                {source.excerpt}
              </p>
            </div>
          </section>
        )}

        {/* PDF / ColPali Bounding-Box Preview */}
        {canFetchPageImage && (
          <section aria-label="Page preview" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted">
                {hasCoordinates ? "Highlighted page region" : "Page preview"}
              </h3>
              <div className="flex items-center gap-1">
                {currentImg.url && onExpandVisual && (
                  <button
                    type="button"
                    onClick={() => onExpandVisual(source)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle hover:text-content"
                  >
                    <Maximize2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    Expand
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-line bg-surface p-2">
              {currentImg.loading ? (
                <div className="h-56 animate-pulse rounded-lg bg-subtle" />
              ) : currentImg.url ? (
                <div className="relative mx-auto w-fit max-w-full">
                  <img
                    src={currentImg.url}
                    alt={`Page ${pageNum} of ${source.filename}`}
                    className="block max-h-[340px] w-full rounded-md border border-line object-contain"
                  />
                  {hasCoordinates && (
                    <span
                      aria-label="Highlighted source region"
                      className="pointer-events-none absolute rounded-xs border-2 border-warning bg-warning/25 "
                      style={{
                        left: `${source.coordinates[0] * 100}%`,
                        top: `${source.coordinates[1] * 100}%`,
                        width: `${(source.coordinates[2] - source.coordinates[0]) * 100}%`,
                        height: `${(source.coordinates[3] - source.coordinates[1]) * 100}%`,
                      }}
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
                  <p className="text-xs text-muted">{currentImg.error}</p>
                  {isPdf && onExpandPdf && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onExpandPdf(
                          source.document_id,
                          source.filename,
                          source.page,
                          edition
                        )
                      }
                    >
                      Open full PDF
                    </Button>
                  )}
                </div>
              )}
            </div>

            {isPdf && currentImg.url && onExpandPdf && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() =>
                  onExpandPdf(
                    source.document_id,
                    source.filename,
                    source.page,
                    edition
                  )
                }
              >
                <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                Open interactive PDF (p. {pageNum})
              </Button>
            )}
          </section>
        )}
      </div>

      {/* Footer hint */}
      <div className="shrink-0 border-t border-line px-4 py-2 text-[11px] text-muted">
        Press <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">Esc</kbd> to close drawer
      </div>
    </aside>
  );
}
