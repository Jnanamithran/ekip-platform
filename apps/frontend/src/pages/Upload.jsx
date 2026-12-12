import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDocument,
  getDepartments,
  getDocumentsPage,
  getDocumentFolders,
  getOrganizationRoles,
  reindexDocument,
  updateDocumentAccess,
  updateDocumentFolderAccess,
  uploadDocument,
} from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import DocumentPreview from "../components/documents/DocumentPreview";
import DocumentVersions from "../components/documents/DocumentVersions";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";

export default function Upload() {
  const { user } = useAuth();
  const canUpload = Boolean(user?.is_owner || user?.permissions?.includes("documents:upload"));
  const canDelete = Boolean(user?.is_owner || user?.permissions?.includes("documents:delete"));
  const canReindex = Boolean(user?.is_owner || user?.permissions?.includes("documents:reindex"));
  const canSearch = Boolean(user?.is_owner || user?.permissions?.includes("documents:search"));
  const canManageAccess = Boolean(
    user?.is_owner || user?.permissions?.includes("documents:manage_access")
  );
  const fileInput = useRef(null);
  const folderInput = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadedPages = useRef(1);
  const documentRequest = useRef(null);
  const [uploadQueue, setUploadQueue] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingIds, setDeletingIds] = useState([]);
  const [reindexingIds, setReindexingIds] = useState([]);
  const [preview, setPreview] = useState(null);
  const [versionDocument, setVersionDocument] = useState(null);
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState("");
  const [selectedRoleIds, setSelectedRoleIds] = useState(
    user?.role_id ? [user.role_id] : []
  );
  const [accessEdit, setAccessEdit] = useState(null);
  const [accessRoleIds, setAccessRoleIds] = useState([]);
  const [accessDepartmentId, setAccessDepartmentId] = useState("");
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [folders, setFolders] = useState([]);
  const [foldersError, setFoldersError] = useState("");
  const [folderAccessEdit, setFolderAccessEdit] = useState(null);
  const [folderAccessRoleIds, setFolderAccessRoleIds] = useState([]);
  const [folderAccessSaving, setFolderAccessSaving] = useState(false);
  const [folderAccessError, setFolderAccessError] = useState("");

  // Department selection state
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [loadingDepts, setLoadingDepts] = useState(true);

  const [notice, setNotice] = useState("");
  const [reindexError, setReindexError] = useState("");

  const fetchDocuments = useCallback((after) => {
    const previous = documentRequest.current;
    if (previous && !after) return previous;

    const job = (async () => {
      await previous;
      try {
        const documents = [];
        let cursor = after;
        let warning = "";
        const pageCount = after ? 1 : loadedPages.current;

        for (let pageNumber = 0; pageNumber < pageCount; pageNumber += 1) {
          const page = await getDocumentsPage(cursor);
          documents.push(...page.documents);
          cursor = page.nextCursor;
          warning = page.warning || warning;
          if (!cursor) break;
        }

        const items = documents.map((doc) => ({
          id: doc.id,
          filename: doc.filename,
          fileType: doc.file_type,
          departmentId: doc.department_id,
          departmentName: doc.department_name || doc.department?.name || "",
          allowedRoleIds: doc.allowed_role_ids || [],
          previewAvailable: doc.preview_available,
          processing: doc.status === "Processing",
          versionNumber: doc.version_number,
          isIndexed: doc.status === "Indexed",
          retryable: ["Failed", "Timed out"].includes(doc.status) || doc.stage?.startsWith("Re-index failed."),
          status:
            doc.status === "Processing"
              ? doc.stage || "Processing..."
              : doc.status === "Failed" || doc.status === "Timed out"
              ? `${doc.status}: ${doc.stage}`
              : doc.status === "Indexed"
              ? `Indexed (${doc.chunk_count} chunks)`
              : doc.status,
          warning: doc.status === "Indexed" && doc.stage !== "Complete" ? doc.stage : null,
          progress: doc.progress,
        }));
        setUploads((current) => {
          if (!after) return items;
          const byId = new Map(current.map((item) => [item.id, item]));
          for (const item of items) byId.set(item.id, item);
          return [...byId.values()];
        });
        if (after) loadedPages.current += 1;
        setNextCursor(cursor ?? null);
        setLoadError(warning);
      } catch (err) {
        setLoadError(err.message || "Failed to load documents");
      }
    })();
    documentRequest.current = job;
    return job.finally(() => {
      if (documentRequest.current === job) documentRequest.current = null;
    });
  }, []);

  const refreshDocuments = useCallback(() => fetchDocuments(), [fetchDocuments]);

  async function loadMoreDocuments() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      await fetchDocuments(nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    if (!canManageAccess) return;

    let active = true;
    setRolesLoading(true);
    setRolesError("");
    getOrganizationRoles()
      .then((result) => {
        if (!active) return;
        const availableRoles = (result.roles || []).filter(
          (role) => !role.scope_review_required
        );
        setRoles(availableRoles);
        if (!availableRoles.length) {
          setRolesError("No organization roles are available. Ask an administrator to configure roles before uploading.");
          setSelectedRoleIds([]);
          return;
        }
        setSelectedRoleIds((current) => {
          const stillValid = current.filter((id) => availableRoles.some((role) => role.id === id));
          if (stillValid.length) return stillValid;
          return user?.role_id && availableRoles.some((role) => role.id === user.role_id)
            ? [user.role_id]
            : [];
        });
      })
      .catch((error) => {
        if (active) setRolesError(error.message || "Could not load organization roles.");
      })
      .finally(() => {
        if (active) setRolesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canManageAccess, user?.role_id]);

  useEffect(() => {
    if (!canManageAccess) return;
    let active = true;
    getDocumentFolders()
      .then((result) => {
        if (active) setFolders(result.folders || []);
      })
      .catch((error) => {
        if (active) setFoldersError(error.message || "Could not load folder permissions.");
      });
    return () => {
      active = false;
    };
  }, [canManageAccess]);

  const rolesForSelectedDepartment = roles.filter(
    (role) => role.scope !== "department" || role.department_id === selectedDeptId
  );
  const rolesForAccessDepartment = roles.filter(
    (role) =>
      role.scope !== "department" || role.department_id === accessDepartmentId
  );
  const selectedScopedRoleIds = [
    ...new Set([
      ...selectedRoleIds.filter((id) =>
        rolesForSelectedDepartment.some((role) => role.id === id)
      ),
      ...rolesForSelectedDepartment
        .filter((role) => role.is_owner)
        .map((role) => role.id),
    ]),
  ];
  const loadDepartments = useCallback(async () => {
    setLoadingDepts(true);
    try {
      const deptRes = await getDepartments().catch(() => ({ departments: [] }));
      const depts = deptRes.departments || [];
      setDepartments(depts);

      // Default selected department to user's assigned department or first available
      if (depts.length > 0) {
        const userDeptExists = depts.some((d) => d.id === user?.department_id);
        setSelectedDeptId((prev) => prev || (userDeptExists ? user.department_id : depts[0].id));
      }
    } catch (err) {
      console.error("Failed to load departments:", err);
    } finally {
      setLoadingDepts(false);
    }
  }, [user?.department_id]);

  useEffect(() => {
    loadDepartments();
    refreshDocuments();
    const intervalId = window.setInterval(refreshDocuments, 5000);
    return () => window.clearInterval(intervalId);
  }, [loadDepartments, refreshDocuments]);

  async function uploadFiles(files, roleIds) {
    if (!files.length) return;

    if (!selectedDeptId) {
      setLoadError("Please select a department before uploading files.");
      return;
    }
    if (!roleIds.length || (canManageAccess && rolesError)) {
      setLoadError(rolesError || "Select at least one allowed role before uploading.");
      return;
    }

    setLoadError("");
    setNotice("");
    setUploadingFiles(true);

    // Initialize queue items
    const newItems = files.map((file, idx) => ({
      key: `${file.name}-${Date.now()}-${idx}`,
      file,
      filename: file.name,
      folderPath: file.webkitRelativePath
        ? file.webkitRelativePath.split("/").slice(0, -1).join("/")
        : "",
      status: "Uploading...",
      progress: 0,
      error: null,
    }));
    setUploadQueue((prev) => [...newItems, ...prev]);

    // Process files sequentially
    for (const item of newItems) {
      try {
        const result = await uploadDocument(
          item.file,
          (pct) => {
            setUploadQueue((q) =>
              q.map((x) => (x.key === item.key ? { ...x, progress: pct } : x))
            );
          },
          roleIds,
          selectedDeptId || undefined,
          item.folderPath
        );
        const status = {
          unchanged: "Already indexed",
          replacement_queued: "Replacement queued",
          already_queued: "Already queued for indexing",
        }[result?.disposition] || "Queued for indexing";
        setUploadQueue((q) =>
          q.map((x) =>
            x.key === item.key
              ? { ...x, status, progress: 100 }
              : x
          )
        );
      } catch (err) {
        setUploadQueue((q) =>
          q.map((x) =>
            x.key === item.key
              ? { ...x, status: "Failed", error: err.message || "Upload failed" }
              : x
          )
        );
      }
    }

    if (fileInput.current) fileInput.current.value = "";
    if (folderInput.current) folderInput.current.value = "";
    setPendingFiles([]);
    await refreshDocuments();
    if (canManageAccess) {
      try {
        const result = await getDocumentFolders();
        setFolders(result.folders || []);
        setFoldersError("");
      } catch (error) {
        setFoldersError(error.message || "Could not refresh folder permissions.");
      }
    }
    setUploadingFiles(false);
  }

  function openFolderAccessEditor(folder) {
    setFolderAccessEdit(folder);
    const departmentRoles = roles.filter((role) =>
      role.scope !== "department" || role.department_id === folder.department_id
    );
    setFolderAccessRoleIds([...new Set([
      ...(folder.allowed_role_ids || []),
      ...(departmentRoles.some((role) => role.id === user?.role_id) ? [user.role_id] : []),
    ])]);
    setFolderAccessError("");
  }

  async function saveFolderAccess(event) {
    event.preventDefault();
    if (!folderAccessEdit || !folderAccessRoleIds.length) {
      setFolderAccessError("Choose at least one allowed role.");
      return;
    }
    setFolderAccessSaving(true);
    setFolderAccessError("");
    try {
      const result = await updateDocumentFolderAccess(folderAccessEdit.id, folderAccessRoleIds);
      setFolders((current) => current.map((folder) => folder.id === folderAccessEdit.id
        ? {
          ...folder,
          permissions_inherited: false,
          allowed_role_ids: folderAccessRoleIds,
        }
        : folder));
      setNotice(result.index_sync_pending
        ? 'Folder access updated. Index synchronization queued.'
        : `Folder access updated for "${folderAccessEdit.relative_path}".`);
      setFolderAccessEdit(null);
      await refreshDocuments();
    } catch (error) {
      setFolderAccessError(error.message || "Failed to update folder access.");
    } finally {
      setFolderAccessSaving(false);
    }
  }

  function handleFiles(filesList) {
    const files = Array.from(filesList);
    setPendingFiles(files);
    setLoadError("");
  }

  function handleFileInputChange(event) {
    if (event.target.files) {
      handleFiles(event.target.files);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files) {
      handleFiles(event.dataTransfer.files);
    }
  }

  async function handleDelete(document) {
    if (!window.confirm(`Delete "${document.filename}"?`)) return;
    setDeletingIds((prev) => [...prev, document.id]);
    setDeleteError("");
    try {
      const result = await deleteDocument(document.id);
      setUploads((current) => current.filter((u) => u.id !== document.id));
      if (result.index_sync_pending) setNotice('Document deleted. Index cleanup queued.');
    } catch (err) {
      setDeleteError(err.message || "Delete failed");
    } finally {
      setDeletingIds((prev) => prev.filter((id) => id !== document.id));
    }
  }

  async function handleReindex(document) {
    if (!window.confirm(`Reindex "${document.filename}"? Its current search index will be replaced.`)) {
      return;
    }
    setReindexError("");
    setNotice("");
    setReindexingIds((current) => [...current, document.id]);
    try {
      await reindexDocument(document.id);
      setNotice(`"${document.filename}" was queued for indexing.`);
      await refreshDocuments();
    } catch (err) {
      setReindexError(err.message || `Failed to reindex "${document.filename}".`);
      await refreshDocuments();
    } finally {
      setReindexingIds((current) => current.filter((id) => id !== document.id));
    }
  }

  function openAccessEditor(document) {
    setAccessEdit(document);
    setAccessDepartmentId(document.departmentId);
    const allowedRoleIds = new Set(
      roles
        .filter(
          (role) =>
            role.scope !== "department" ||
            role.department_id === document.departmentId
        )
        .map((role) => role.id)
    );
    setAccessRoleIds([
      ...new Set([
        ...document.allowedRoleIds.filter((id) => allowedRoleIds.has(id)),
        ...roles
          .filter((role) => role.is_owner)
          .map((role) => role.id),
      ]),
    ]);
    setAccessError("");
  }

  async function saveDocumentAccess(event) {
    event.preventDefault();
    if (!accessEdit || !accessRoleIds.length || !accessDepartmentId) {
      setAccessError("Choose a department and at least one allowed role.");
      return;
    }
    setAccessSaving(true);
    setAccessError("");
    try {
      const result = await updateDocumentAccess(accessEdit.id, {
        allowed_role_ids: accessRoleIds,
        department_id: accessDepartmentId,
      });
      setNotice(result.index_sync_pending
        ? 'Document access updated. Index synchronization queued.'
        : `Access updated for "${accessEdit.filename}".`);
      setAccessEdit(null);
      await refreshDocuments();
    } catch (error) {
      setAccessError(error.message || "Failed to update document access.");
    } finally {
      setAccessSaving(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-4xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Upload documents</h1>
          <p className="text-sm text-muted">
            Upload PDF, DOCX, XLSX, or TXT documents. Documents are indexed and linked to your selected department.
          </p>
        </div>
        <label
          htmlFor="dept-select"
          className="flex w-full max-w-64 flex-col gap-2 text-sm font-medium text-content"
        >
          Department
          {loadingDepts ? (
            <span className="py-2 text-xs font-normal text-muted">Loading departments…</span>
          ) : departments.length === 0 ? (
            <span className="py-2 text-xs font-normal text-danger">No departments found.</span>
          ) : (
            <select
              id="dept-select"
              value={selectedDeptId}
              onChange={(event) => {
                const departmentId = event.target.value;
                setSelectedDeptId(departmentId);
                const allowedRoleIds = new Set(
                  roles
                    .filter(
                      (role) =>
                        role.scope !== "department" ||
                        role.department_id === departmentId
                    )
                    .map((role) => role.id)
                );
                setSelectedRoleIds((current) =>
                  current.filter((id) => allowedRoleIds.has(id))
                );
              }}
              className="form-control"
            >
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name} {dept.workspace?.name ? `(${dept.workspace.name})` : ""}
                </option>
              ))}
            </select>
          )}
          {selectedDeptId && departments.length > 0 && departments.find(
            (department) => department.id === selectedDeptId
          )?.description && (
            <span className="max-w-64 font-normal text-muted">
              {departments.find((department) => department.id === selectedDeptId)?.description}
            </span>
          )}
        </label>
      </div>

      {notice && (
        <div
          role="status"
          className="notice notice-success"
        >
          {notice}
        </div>
      )}
      {loadError && (
        <div
          role="alert"
          className="notice notice-error"
        >
          {loadError}
        </div>
      )}

      {/* Upload Dropzone */}
      <Card className="p-4 sm:p-6">
        <label
          className="block cursor-pointer rounded-lg border border-dashed border-control bg-background transition-colors duration-150 hover:bg-subtle focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.txt"
            className="sr-only"
            disabled={!canUpload}
            onChange={handleFileInputChange}
          />
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            {dragging ? (
              <p className="text-sm font-medium text-accent">Drop files here to upload</p>
            ) : (
              <p className="text-sm font-medium text-content">
                Click to browse or drop files here
              </p>
            )}
            <p className="text-xs text-muted">
              Supports multiple files: PDF, DOCX, XLSX, TXT (up to 50 MB each)
            </p>
          </div>
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            ref={folderInput}
            type="file"
            multiple
            webkitdirectory=""
            directory=""
            accept=".pdf,.docx,.xlsx,.txt"
            className="sr-only"
            disabled={!canUpload}
            onChange={handleFileInputChange}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!canUpload}
            onClick={() => folderInput.current?.click()}
          >
            Select a folder
          </Button>
          <p className="text-xs text-muted">
            Folder structure is stored in EKIP; original files are uploaded unchanged. Selected roles apply to a new folder.
          </p>
        </div>
        {pendingFiles.length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <p className="mb-2 text-xs font-medium text-content">
              Selected files ({pendingFiles.length})
            </p>
            <ul className="mb-3 max-h-24 overflow-auto text-xs text-muted">
              {pendingFiles.map((file, index) => (
                <li key={`${file.name}-${index}`} className="truncate font-mono">{file.name}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 border-t border-line pt-4">
          <div className="mb-2">
            <h3 className="text-sm font-medium text-content">Allowed Roles</h3>
            <p className="text-xs text-muted">
              Department authorization and allowed roles are separate checks. A user needs both. For folder uploads,
              these roles become the folder policy and are inherited by its subfolders and files.
            </p>
          </div>
          {canManageAccess ? (
            rolesLoading ? (
              <p className="text-xs text-muted">Loading organization roles…</p>
            ) : rolesError ? (
              <p role="alert" className="text-xs text-danger">{rolesError}</p>
            ) : rolesForSelectedDepartment.length === 0 ? (
              <p className="text-xs text-danger">No roles are available; uploads are disabled.</p>
            ) : (
              <fieldset className="flex flex-col gap-2">
                <legend className="sr-only">Select roles that can access these documents</legend>
                <label className="flex items-center gap-2 text-xs font-medium text-content">
                  <input
                    type="checkbox"
                    checked={
                      rolesForSelectedDepartment.length > 0 &&
                      selectedScopedRoleIds.length === rolesForSelectedDepartment.length
                    }
                    onChange={(event) =>
                      setSelectedRoleIds(
                        event.target.checked
                          ? rolesForSelectedDepartment.map((role) => role.id)
                          : rolesForSelectedDepartment
                              .filter((role) => role.is_owner)
                              .map((role) => role.id)
                      )
                    }
                  />
                  Select all
                </label>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {rolesForSelectedDepartment.map((role) => (
                    <label key={role.id} className="flex items-center gap-2 text-xs text-content">
                      <input
                        type="checkbox"
                        checked={role.is_owner || selectedScopedRoleIds.includes(role.id)}
                        disabled={role.is_owner}
                        onChange={() =>
                          setSelectedRoleIds((current) =>
                            current.includes(role.id)
                              ? current.filter((id) => id !== role.id)
                              : [...current, role.id]
                          )
                        }
                      />
                      {role.name}
                      {role.scope === "department" && (
                        <span className="text-muted">
                          {" "}({departments.find((department) => department.id === role.department_id)?.name || "Department"})
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          ) : (
            <p className="text-xs text-muted">
              These documents will be accessible only to your assigned role
              {user?.role ? ` (${user.role})` : ""}. Contact an administrator to assign additional roles.
            </p>
          )}
          <Button
            type="button"
            disabled={(
              !canUpload ||
              !pendingFiles.length ||
              uploadingFiles ||
              !selectedDeptId ||
              !selectedScopedRoleIds.length ||
              (canManageAccess &&
                (rolesLoading || rolesError || !rolesForSelectedDepartment.length))
            )}
            className="mt-4"
            onClick={() => uploadFiles(pendingFiles, selectedScopedRoleIds)}
          >
            {uploadingFiles
              ? "Uploading…"
              : `Upload${pendingFiles.length ? ` ${pendingFiles.length} selected file${pendingFiles.length === 1 ? "" : "s"}` : ""}`}
          </Button>
        </div>
      </Card>

      {/* Upload Queue Progress */}
      {uploadQueue.length > 0 && (
        <Card className="divide-y divide-line overflow-hidden">
          <div className="flex items-center justify-between gap-2 bg-subtle px-4 py-3">
            <h3 className="text-sm font-semibold text-content">
              Upload queue
            </h3>
            <button
              type="button"
              onClick={() => setUploadQueue([])}
              className="text-xs text-muted hover:text-content"
            >
              Clear
            </button>
          </div>
          {uploadQueue.map((item) => (
            <div key={item.key} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <span className="max-w-full truncate font-mono font-medium text-content sm:max-w-sm">{item.filename}</span>
              <div className="flex items-center gap-3">
                {item.error ? (
                  <span className="text-danger">{item.error}</span>
                ) : item.progress === 100 ? (
                  <span className="text-success font-medium">Uploaded</span>
                ) : (
                  <span className="text-muted">{item.progress}% ({item.status})</span>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}

      {canManageAccess && (
        <section aria-label="Document folder permissions">
          <h2 className="mb-3 text-base font-semibold text-content">Folder permissions</h2>
          {foldersError && <p role="alert" className="mb-3 text-sm text-danger">{foldersError}</p>}
          {folders.length === 0 ? (
            <Card className="p-4 text-sm text-muted">
              No persistent folders yet. Select a folder above to create a folder tree with inherited access.
            </Card>
          ) : (
            <Card className="divide-y divide-line overflow-hidden">
              {folders.map((folder) => (
                <div key={folder.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="break-all font-mono text-sm font-medium text-content">
                      {folder.relative_path}
                    </p>
                    <p className="text-xs text-muted">
                      {departments.find((department) => department.id === folder.department_id)?.name || "Department"}
                      {" · "}{folder._count.documents} direct documents
                      {" · "}{folder.permissions_inherited ? "Inherits parent access" : "Explicit folder policy"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => openFolderAccessEditor(folder)}
                  >
                    Edit folder access
                  </Button>
                </div>
              ))}
            </Card>
          )}
        </section>
      )}

      {/* Documents List */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-content">Organization documents ({uploads.length})</h2>
        </div>

        {uploads.length === 0 && !loadError ? (
          <Card className="p-8 text-center text-sm text-muted">
            No documents uploaded yet. Upload a document to get started.
          </Card>
        ) : (
          <Card className="divide-y divide-line overflow-hidden">
            {uploads.map((upload) => (
              <div
                key={upload.id}
                className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-background"
              >
                <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 xl:flex-1">
                  <span className="max-w-full truncate font-mono text-sm font-medium text-content">
                    {upload.filename}
                  </span>
                  {upload.departmentName && (
                    <span className="rounded-md border border-line bg-subtle px-2 py-1 text-xs font-medium text-muted">
                      {upload.departmentName}
                    </span>
                  )}
                  {upload.folder_path && (
                    <span className="max-w-full break-all rounded-md border border-line bg-subtle px-2 py-1 font-mono text-xs text-muted">
                      {upload.folder_path}
                    </span>
                  )}
                  <span className="rounded-md border border-line bg-subtle px-2 py-1 font-mono text-xs font-medium text-muted uppercase">
                    {upload.fileType}
                  </span>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="text-xs text-muted">
                    <span>{upload.status}{upload.processing ? ` (${upload.progress}%)` : ""}</span>
                    {upload.warning && (
                      <p className="mt-1 rounded-md bg-subtle px-2 py-1 font-medium text-content">Warning — {upload.warning}</p>
                    )}
                  </div>
                  {upload.previewAvailable && (
                    <button
                      type="button"
                      className="text-xs font-medium text-accent hover:underline"
                      onClick={() =>
                        setPreview({
                          documentId: upload.id,
                          filename: upload.filename,
                          fileType: upload.fileType,
                        })
                      }
                    >
                      Preview
                    </button>
                  )}
                  {canSearch && upload.versionNumber && (
                    <button type="button" className="text-xs font-medium text-accent hover:underline"
                      onClick={() => setVersionDocument(upload)}>
                      Versions
                    </button>
                  )}
                  {canReindex && (
                    <button
                      type="button"
                      disabled={upload.processing || reindexingIds.includes(upload.id)}
                      className="text-xs font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => handleReindex(upload)}
                      title={
                        upload.processing
                          ? "This document is already processing"
                          : "Rebuild this document's search index"
                      }
                    >
                      {reindexingIds.includes(upload.id) ? "Queuing…" : upload.retryable ? "Retry indexing" : "Reindex"}
                    </button>
                  )}
                  {canManageAccess && (
                    <button
                      type="button"
                      disabled={upload.processing}
                      className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
                      onClick={() => openAccessEditor(upload)}
                      title="Change this document's department and allowed roles"
                    >
                      Edit access
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      disabled={deletingIds.includes(upload.id)}
                      className="text-xs font-medium text-danger hover:underline disabled:opacity-50"
                      onClick={() => handleDelete(upload)}
                    >
                      {deletingIds.includes(upload.id) ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        )}
        {nextCursor && (
          <Button className="mt-4" variant="secondary" onClick={loadMoreDocuments} disabled={loadingMore}>
            {loadingMore ? "Loading documents…" : "Load more"}
          </Button>
        )}
      </div>

      {deleteError && (
        <p role="alert" className="text-sm text-danger">
          {deleteError}
        </p>
      )}
      {reindexError && (
        <p role="alert" className="text-sm text-danger">
          {reindexError}
        </p>
      )}

      {versionDocument && (
        <DocumentVersions
          document={versionDocument}
          options={uploads.filter((item) => item.id !== versionDocument.id && item.isIndexed && item.versionNumber)}
          canEdit={canReindex && versionDocument.isIndexed}
          onClose={() => setVersionDocument(null)}
        />
      )}

      {/* Document Preview Modal */}
      {preview && (
        <DocumentPreview
          documentId={preview.documentId}
          filename={preview.filename}
          fileType={preview.fileType}
          onClose={() => setPreview(null)}
        />
      )}

      {folderAccessEdit && (
        <ModalBackdrop>
          <Card className="flex max-h-[calc(100dvh-3rem)] w-full max-w-lg flex-col gap-4 overflow-auto p-6">
            <div>
              <h2 className="text-lg text-content">Edit folder access</h2>
              <p className="break-all font-mono text-xs text-muted">{folderAccessEdit.relative_path}</p>
              <p className="mt-2 text-xs text-muted">
                Changes propagate to indexed files and subfolders that inherit this policy. Explicit subfolder policies
                and per-file access overrides remain unchanged.
              </p>
            </div>
            <form onSubmit={saveFolderAccess} className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="text-xs font-medium text-content">Allowed roles</legend>
                {roles.filter((role) =>
                  role.scope !== "department" || role.department_id === folderAccessEdit.department_id
                ).map((role) => (
                  <label key={role.id} className="flex items-center gap-2 text-xs text-content">
                    <input
                      type="checkbox"
                      checked={role.is_owner || folderAccessRoleIds.includes(role.id)}
                      disabled={role.is_owner || role.id === user?.role_id}
                      onChange={() => setFolderAccessRoleIds((current) =>
                        current.includes(role.id)
                          ? current.filter((id) => id !== role.id)
                          : [...current, role.id]
                      )}
                    />
                    {role.name}{role.scope === "department" ? " · department role" : ""}
                  </label>
                ))}
              </fieldset>
              {folderAccessError && <p role="alert" className="text-sm text-danger">{folderAccessError}</p>}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={folderAccessSaving}
                  onClick={() => setFolderAccessEdit(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={folderAccessSaving}>
                  {folderAccessSaving ? "Saving…" : "Save folder access"}
                </Button>
              </div>
            </form>
          </Card>
        </ModalBackdrop>
      )}

      {accessEdit && (
        <ModalBackdrop>
          <Card className="flex max-h-[calc(100dvh-3rem)] w-full max-w-lg flex-col gap-4 overflow-auto p-6">
            <div>
              <h2 className="text-lg text-content">Edit document access</h2>
              <p className="truncate font-mono text-xs text-muted">{accessEdit.filename}</p>
              <p className="mt-2 text-xs text-muted">
                Users must pass both department authorization and an allowed-role check.
              </p>
            </div>
            <form onSubmit={saveDocumentAccess} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-xs font-medium text-content">
                Department
                <select
                  value={accessDepartmentId}
                  onChange={(event) => {
                    const departmentId = event.target.value;
                    setAccessDepartmentId(departmentId);
                    const allowedRoleIds = new Set(
                      roles
                        .filter(
                          (role) =>
                            role.scope !== "department" ||
                            role.department_id === departmentId
                        )
                        .map((role) => role.id)
                    );
                    setAccessRoleIds((current) =>
                      [
                        ...new Set([
                          ...current.filter((id) => allowedRoleIds.has(id)),
                          ...roles
                            .filter((role) => role.is_owner)
                            .map((role) => role.id),
                        ]),
                      ]
                    );
                  }}
                  className="form-control"
                  required
                >
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>{department.name}</option>
                  ))}
                </select>
              </label>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-xs font-medium text-content">Allowed Roles</legend>
                {rolesLoading && <p className="text-xs text-muted">Loading roles…</p>}
                {rolesError && <p role="alert" className="text-xs text-danger">{rolesError}</p>}
                {rolesForAccessDepartment.map((role) => (
                  <label key={role.id} className="flex items-center gap-2 text-sm text-content">
                    <input
                      type="checkbox"
                      checked={role.is_owner || accessRoleIds.includes(role.id)}
                      disabled={role.is_owner}
                      onChange={() =>
                        setAccessRoleIds((current) =>
                          current.includes(role.id)
                            ? current.filter((id) => id !== role.id)
                            : [...current, role.id]
                        )
                      }
                    />
                    {role.name}
                  </label>
                ))}
                {!rolesForAccessDepartment.length && !rolesLoading && !rolesError && (
                  <p className="text-xs text-muted">
                    No roles are available for this department.
                  </p>
                )}
              </fieldset>
              {accessError && <p role="alert" className="text-sm text-danger">{accessError}</p>}
              <div className="flex justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={accessSaving}
                  onClick={() => setAccessEdit(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={accessSaving || rolesLoading || Boolean(rolesError) || !accessRoleIds.length}
                >
                  {accessSaving ? "Saving…" : "Save access"}
                </Button>
              </div>
            </form>
          </Card>
        </ModalBackdrop>
      )}

    </PageTransition>
  );
}
