import Button from "../ui/Button";
import Card from "../ui/Card";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const statusLabels = { Indexed: "Ready", Processing: "Indexing", Failed: "Failed", "Timed out": "Timed out" };
const statusColors = {
  Indexed: "bg-success-subtle text-success",
  Processing: "bg-accent-subtle text-accent",
  Failed: "bg-danger-subtle text-danger",
  "Timed out": "bg-danger-subtle text-danger",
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
    const hasMatch = (q || status) && visible.some(({ folderPath }) =>
      folderPath === folder.relative_path || folderPath?.startsWith(folder.relative_path + "/")
    );
    if ((status && !hasMatch) || (q && !hasMatch && !folder.relative_path.toLowerCase().includes(q.trim().toLowerCase()))) {
      continue;
    }
    getGroup(folder.department_id, folder.department_name).folders.push(folder);
  }
  return [...groups.values()].sort((left, right) => collator.compare(left.name, right.name));
}

function DocumentRow({ document, actions, deleting, reindexing }) {
  const { filename, folderPath, createdAt, state, processing, progress, stage } = document;
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-3 py-3 sm:px-4">
      <div className="min-w-0 flex-[1_1_13rem]">
        <p className="wrap-anywhere text-sm font-medium text-content">{filename}</p>
        {(folderPath || createdAt) && (
          <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs wrap-anywhere text-muted">
            {folderPath && <span>{folderPath}</span>}
            {createdAt && <time dateTime={createdAt}>{dates.format(new Date(createdAt))}</time>}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-[1_1_13rem] flex-col gap-1">
        <span className={`w-fit rounded-md px-2 py-0.5 text-xs font-medium ${statusColors[state] || "bg-subtle text-muted"}`}>
          {statusLabels[state] || state}{processing && ` · ${progress}%`}
        </span>
        {(processing || state === "Failed" || state === "Timed out" || document.warning) && stage && (
          <p className="text-xs wrap-anywhere text-muted">{stage}</p>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-2 pt-0.5">
        {document.previewAvailable && (
          <button type="button" className={actionClass} onClick={() => actions.preview(document)}>Preview</button>
        )}
        {actions.versions && document.versionNumber && (
          <button type="button" className={actionClass} onClick={() => actions.versions(document)}>Versions</button>
        )}
        {actions.reindex && (
          <button type="button" className={actionClass} disabled={processing || reindexing}
            onClick={() => actions.reindex(document)}>
            {reindexing ? "Queuing…" : document.retryable ? "Retry indexing" : "Reindex"}
          </button>
        )}
        {actions.editAccess && (
          <button type="button" className={actionClass} disabled={processing}
            onClick={() => actions.editAccess(document)}>
            Edit access
          </button>
        )}
        {actions.deleteDocument && (
          <button type="button" className={deleteClass} disabled={processing || deleting}
            title={processing ? "Wait for indexing to finish" : undefined}
            onClick={() => actions.deleteDocument(document)}>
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
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
      <div className="min-w-0">
        <p className="text-sm font-medium wrap-anywhere text-content">{folder.relative_path}</p>
        <p className="text-xs text-muted">
          {count} {count === 1 ? "file" : "files"} directly in this folder
          {actions.editFolder && (folder.permissions_inherited ? " · Inherited access" : " · Folder access policy")}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-2">
        {actions.editFolder && (
          <button type="button" className={actionClass} disabled={deleting}
            onClick={() => actions.editFolder(folder)}>
            Edit folder access
          </button>
        )}
        {actions.deleteFolder && folder.can_delete && (
          <button type="button" className={deleteClass} disabled={deleting}
            onClick={() => actions.deleteFolder(folder)}>
            {deleting ? "Deleting…" : "Delete folder"}
          </button>
        )}
      </div>
    </li>
  );
}

export default function DocumentLibrary({
  documents, folders, departments, filters, setFilters, loading, loadError, foldersError,
  nextCursor, loadingMore, loadMore, actions, deletingIds, deletingFolderId, reindexingIds,
}) {
  const groups = groupByDepartment(documents, folders, departments, filters);

  return (
    <section aria-label="Organization documents" className="space-y-3">
      <Card className="grid gap-2.5 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,auto)_minmax(8rem,auto)]">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
          Search documents
          <input type="search" maxLength={200} value={filters.q} placeholder="File name or folder"
            className="form-control" onChange={(event) => setFilters({ ...filters, q: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Status
          <select value={filters.status} className="form-control"
            onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
            <option value="">All statuses</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Sort by
          <select value={filters.sort} className="form-control"
            onChange={(event) => setFilters({ ...filters, sort: event.target.value })}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name A–Z</option>
          </select>
        </label>
      </Card>
      {loadError && <p role="alert" className="notice notice-error">{loadError}</p>}
      {foldersError && <p role="alert" className="notice notice-error">{foldersError}</p>}
      {loading ? (
        <Card className="p-4 text-sm text-muted"><p role="status">Loading documents…</p></Card>
      ) : groups.length === 0 ? (
        <Card className="p-4 text-sm text-muted">
          {filters.q || filters.status ? "No documents match these filters." : "No documents or folders to show."}
        </Card>
      ) : groups.map((group) => (
        <Card key={group.id} className="divide-y divide-line">
          <h2 className="px-3 py-2.5 text-base wrap-anywhere text-content sm:px-4">{group.name}</h2>
          {group.folders.length > 0 && (
            <details open>
              <summary className="px-3 py-2.5 text-sm font-medium sm:px-4">
                Folders ({group.folders.length})
              </summary>
              <ul className="divide-y divide-line border-t border-line">
                {[...group.folders].sort((a, b) => collator.compare(a.relative_path, b.relative_path)).map((folder) => (
                  <FolderRow key={folder.id} folder={folder} actions={actions} deleting={deletingFolderId === folder.id} />
                ))}
              </ul>
            </details>
          )}
          {group.documents.length > 0 && (
            <ul aria-label={`Documents in ${group.name}`} className="divide-y divide-line">
              {group.documents.map((document) => (
                <DocumentRow key={document.id} document={document} actions={actions}
                  deleting={deletingIds.includes(document.id)} reindexing={reindexingIds.includes(document.id)} />
              ))}
            </ul>
          )}
        </Card>
      ))}
      {!loading && nextCursor && (
        <Button variant="secondary" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "Loading documents…" : "Load more documents"}
        </Button>
      )}
    </section>
  );
}
