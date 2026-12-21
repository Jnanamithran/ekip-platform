import { useId, useState } from "react";
import { X } from "lucide-react";
import ModalBackdrop from "../motion/ModalBackdrop";
import Button from "../ui/Button";
import { DocumentPreviewContent } from "./DocumentPreview";
import DocumentVersions from "./DocumentVersions";

export default function DocumentInspector({
  document, initialTab, options, canSearch, canEditVersions, onEditAccess, onClose, permissionsForm,
}) {
  const id = useId();
  const [active, setActive] = useState(initialTab);
  const tabs = [
    ["preview", "Preview"],
    ...(canSearch ? [["versions", "Version History"]] : []),
    ["permissions", "Permissions"],
  ];

  function navigate(event, index) {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[next][0];
    setActive(tab);
    event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
  }

  return (
    <ModalBackdrop drawer onClose={onClose}>
      <section className="flex h-full w-full max-w-3xl flex-col border-l border-line bg-surface" aria-label="Document inspector">
        <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <h2 className="truncate font-mono text-sm font-semibold">{document.filename}</h2>
          <button type="button" className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-subtle"
            aria-label="Close document inspector" onClick={onClose}><X size={17} /></button>
        </header>
        <div role="tablist" aria-label="Document inspector" className="flex gap-1 border-b border-line px-3">
          {tabs.map(([key, label], index) => (
            <button key={key} id={id + "-" + key} role="tab" type="button"
              aria-selected={active === key} aria-controls={id + "-content"}
              tabIndex={active === key ? 0 : -1} onKeyDown={(event) => navigate(event, index)}
              onClick={() => setActive(key)}
              className="min-h-10 border-b-2 border-transparent px-2 text-sm text-secondary aria-selected:border-accent aria-selected:text-content">
              {label}
            </button>
          ))}
        </div>
        <div id={id + "-content"} role="tabpanel" aria-labelledby={id + "-" + active} tabIndex={0}
          className="flex min-h-0 flex-1 flex-col overflow-auto">
          {active === "preview" && (document.previewAvailable ? (
            <DocumentPreviewContent documentId={document.id} filename={document.filename} fileType={document.fileType} />
          ) : <p className="p-4 text-sm text-muted">Preview is unavailable for this document.</p>)}
          {active === "versions" && <DocumentVersions document={document} options={options} canEdit={canEditVersions} />}
          {active === "permissions" && (permissionsForm || (
            <div className="space-y-3 p-4 text-sm">
              <p>Department <span className="font-medium">{document.departmentName || "Unavailable"}</span></p>
              <p>{document.allowedRoleNames?.length ? document.allowedRoleNames.join(", ") :
                (document.allowedRoleIds?.length || 0) + " allowed roles"}</p>
              {onEditAccess && <Button type="button" variant="secondary" onClick={() => onEditAccess(document)}>Edit access</Button>}
            </div>
          ))}
        </div>
      </section>
    </ModalBackdrop>
  );
}
