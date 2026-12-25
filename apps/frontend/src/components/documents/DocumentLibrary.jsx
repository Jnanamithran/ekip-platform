import { useState } from "react";
import Badge from "../ui/Badge";
import Button from "../ui/Button";
import Card from "../ui/Card";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const statusLabels = { Indexed: "Ready", Processing: "Indexing", Failed: "Failed", "Timed out": "Timed out" };
const statusTones = {
  Indexed: "success",
  Processing: "accent",
  Failed: "danger",
  "Timed out": "danger",
};
const actionClass = "text-xs font-medium text-accent enabled:hover:underline disabled:opacity-50";
const deleteClass = "text-xs font-medium text-danger enabled:hover:underline disabled:opacity-50";

function groupByDepartment(documents, folders, departments, { q, status }) {
  const groups = new Map();
  const names = new Map(departments.map(({ id, name }) => [id, name]));
  const getGroup = (id, label) => {
    const key = id || "";
    const name = label || names.get(id);
    if (!groups.has(key)) {
      groups.set(key, { id: key, name: name || "Other documents", folders: [], documents: [] });
    }
    const group = groups.get(key);
    if (name) group.name = name;
    return group;
  };
  for (const document of documents) {
    getGroup(document.departmentId, document.departmentName).documents.push(document);
  }
  for (const folder of folders) {
    const visible = groups.get(folder.department_id)?.documents || [];
    const hasMatch =
      (q || status) &&
      visible.some(
        ({ folderPath }) =>
          folderPath === folder.relative_path || folderPath?.startsWith(folder.relative_path + "/")
      );
    if (
      (status && !hasMatch) ||
      (q && !hasMatch && !folder.relative_path.toLowerCase().includes(q.trim().toLowerCase()))
    ) {
      continue;
    }
    getGroup(folder.department_id, folder.department_name).folders.push(folder);
  }
  return [...groups.values()].sort((left, right) => collator.compare(left.name, right.name));
}

function DocumentRow({ document, actions, deleting, reindexing, checked, onPick }) {
  const { filename, folderPath, createdAt, uploadedBy, source, state, processing, progress, stage } = document;
  const meta = [
    folderPath && <span key="folder" className="font-mono">{folderPath}</span>,
    source && <span key="source">{source}</span>,
    uploadedBy && <span key="by">by {uploadedBy}</span>,
    createdAt && <time key="at" dateTime={createdAt}>{dates.format(new Date(createdAt))}</time>,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-subtle/40">
      {onPick && <input type="checkbox" aria-label={"Select " + filename} className="mt-1"
        checked={checked} onChange={onPick} disabled={processing || deleting || reindexing} />}
      <div className="min-w-0 flex-[1_1_13rem]">
        <p className="font-mono text-xs font-medium wrap-anywhere text-content">{filename}</p>
        {meta.length > 0 && (
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] wrap-anywhere text-muted">
            {meta.map((item, i) => (
              <span key={item.key} className="inline-flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true">·</span>}
                {item}
              </span>
            ))}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-[1_1_13rem] flex-col gap-1">
        <Badge tone={statusTones[state] || "neutral"} className="w-fit">
          {statusLabels[state] || state}
          {processing && ` · ${progress}%`}
        </Badge>
        {(processing || state === "Failed" || state === "Timed out" || document.warning) && stage && (
          <p className="text-xs wrap-anywhere text-muted">{stage}</p>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-2 pt-0.5">
        {document.previewAvailable && (
          <button type="button" className={actionClass} onClick={() => actions.preview(document)}>
            Preview
          </button>
        )}
        {actions.versions && document.versionNumber && (
          <button type="button" className={actionClass} onClick={() => actions.versions(document)}>
            Versions
          </button>
        )}
        {actions.reindex && (
          <button
            type="button"
            className={actionClass}
            disabled={processing || reindexing}
            onClick={() => actions.reindex(document)}
          >
            {reindexing ? "Queuing…" : document.retryable ? "Retry indexing" : "Reindex"}
          </button>
        )}
        {actions.editAccess && (
          <button
            type="button"
            className={actionClass}
            disabled={processing}
            onClick={() => actions.editAccess(document)}
          >
            Edit access
          </button>
        )}
        {actions.deleteDocument && (
          <button
            type="button"
            className={deleteClass}
            disabled={processing || deleting}
            title={processing ? "Wait for indexing to finish" : undefined}
            onClick={() => actions.deleteDocument(document)}
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        )}
      </div>
    </li>
  );
}

function FolderRow({ folder, actions, deleting }) {
  const count = folder._count.documents;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 hover:bg-subtle/40">
      <div className="min-w-0">
        <p className="font-mono text-xs font-medium wrap-anywhere text-content">
          {folder.relative_path}
        </p>
        <p className="text-[11px] text-muted">
          {count} {count === 1 ? "file" : "files"} directly in this folder
          {actions.editFolder &&
            (folder.permissions_inherited ? " · Inherited access" : " · Folder access policy")}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-2">
        {actions.editFolder && (
          <button
            type="button"
            className={actionClass}
            disabled={deleting}
            onClick={() => actions.editFolder(folder)}
          >
            Edit folder access
          </button>
        )}
        {actions.deleteFolder && folder.can_delete && (
          <button
            type="button"
            className={deleteClass}
            disabled={deleting}
            onClick={() => actions.deleteFolder(folder)}
          >
            {deleting ? "Deleting…" : "Delete folder"}
          </button>
        )}
      </div>
    </li>
  );
}

export default function DocumentLibrary({
  documents,
  folders,
  departments,
  filters,
  setFilters,
  loading,
  loadError,
  foldersError,
  nextCursor,
  loadingMore,
  loadMore,
  actions,
  deletingIds,
  deletingFolderId,
  reindexingIds,
}) {
  const groups = groupByDepartment(documents, folders, departments, filters);
  const [selected, setSelected] = useState([]);
  const selectable = documents.filter(
    (document) => !document.processing && !reindexingIds.includes(document.id) && !deletingIds.includes(document.id)
  );
  const picked = selectable.filter((document) => selected.includes(document.id));
  const allSelected = selectable.length > 0 && picked.length === selectable.length;

  return (
    <section aria-label="Organization documents" className="space-y-3">
      <Card className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,auto)_minmax(9rem,auto)]">
        <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-secondary">
          Search documents
          <input
            type="search"
            maxLength={200}
            value={filters.q}
            placeholder="File name or folder"
            className="form-control"
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
          />
        </label>
        <Select
          label="Status"
          value={filters.status}
          onChange={(event) => setFilters({ ...filters, status: event.target.value })}
        >
          <option value="">All statuses</option>
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </Select>
        <Select
          label="Sort by"
          value={filters.sort}
          onChange={(event) => setFilters({ ...filters, sort: event.target.value })}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A–Z</option>
        </Select>
      </Card>

      {actions.reindexMany && selectable.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-rail px-3.5 py-2 text-xs text-secondary">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-content">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() =>
                  setSelected(allSelected ? [] : selectable.map((document) => document.id))
                }
              />
              <span>{allSelected ? "Deselect all" : "Select all"}</span>
            </label>
            <span className="font-mono text-[11px] text-muted">
              {picked.length} / {selectable.length} selected
            </span>
          </div>
          {picked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={async () => {
                if (await actions.reindexMany(picked)) setSelected([]);
              }}>Reindex selected</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelected([])}>Clear selection</Button>
            </div>
          )}
        </div>
      )}

      {loadError && <StatusBanner tone="error" message={loadError} />}
      {foldersError && <StatusBanner tone="error" message={foldersError} />}

      {loading ? (
        <Card className="p-5 text-sm text-muted">
          <p role="status">Loading documents…</p>
        </Card>
      ) : groups.length === 0 ? (
        <Card className="p-5 text-sm text-muted">
          {filters.q || filters.status
            ? "No documents match these filters."
            : "No documents or folders to show."}
        </Card>
      ) : (
        groups.map((group) => (
          <Card key={group.id} className="divide-y divide-line overflow-hidden">
            <h2 className="bg-rail px-4 py-2.5 text-xs font-semibold uppercase tracking-wider wrap-anywhere text-secondary">
              {group.name}
            </h2>
            {group.folders.length > 0 && (
              <details open>
                <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-content">
                  Folders ({group.folders.length})
                </summary>
                <ul className="divide-y divide-line border-t border-line">
                  {[...group.folders]
                    .sort((a, b) => collator.compare(a.relative_path, b.relative_path))
                    .map((folder) => (
                      <FolderRow
                        key={folder.id}
                        folder={folder}
                        actions={actions}
                        deleting={deletingFolderId === folder.id}
                      />
                    ))}
                </ul>
              </details>
            )}
            {group.documents.length > 0 && (
              <ul aria-label={`Documents in ${group.name}`} className="divide-y divide-line">
                {group.documents.map((document) => (
                  <DocumentRow
                    key={document.id}
                    document={document}
                    actions={actions}
                    deleting={deletingIds.includes(document.id)}
                    reindexing={reindexingIds.includes(document.id)}
                    checked={selected.includes(document.id)}
                    onPick={actions.reindexMany ? () => setSelected((current) => current.includes(document.id)
                      ? current.filter((id) => id !== document.id) : [...current, document.id]) : undefined}
                  />
                ))}
              </ul>
            )}
          </Card>
        ))
      )}

      {!loading && nextCursor && (
        <Button variant="secondary" size="sm" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "Loading documents…" : "Load more documents"}
        </Button>
      )}
    </section>
  );
}
