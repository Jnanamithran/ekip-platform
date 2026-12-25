import { Upload as UploadIcon, FolderUp } from "lucide-react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  deleteDocument,
  deleteDocumentFolder,
  getDepartments,
  getDocumentsPage,
  getDocumentFolders,
  getOrganizationRoles,
  getUploadQueueStatus,
  isUploadRateLimit,
  reindexDocument,
  updateDocumentAccess,
  updateDocumentFolderAccess,
  uploadDocument,
  uploadRetryDelayMs,
} from "../lib/apiClient";
import { droppedDocumentFiles, selectedDocumentFiles } from "../lib/documentDrop";
import { reconcileUploadQueue } from "../lib/uploadQueue";
import { useAuth } from "../lib/AuthContext";
import DocumentLibrary from "../components/documents/DocumentLibrary";
import KnowledgeCanvas from "../components/documents/KnowledgeCanvas";
import DocumentReviews from "../components/documents/DocumentReviews";
import AccessRequestInbox from "../components/documents/AccessRequestInbox";
import DocumentInspector from "../components/documents/DocumentInspector";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Modal from "../components/ui/Modal";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function Upload() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canUpload = Boolean(user?.is_owner || user?.permissions?.includes("documents:upload"));
  const canDelete = Boolean(user?.is_owner || user?.permissions?.includes("documents:delete"));
  const canReindex = Boolean(user?.is_owner || user?.permissions?.includes("documents:reindex"));
  const canSearch = Boolean(user?.is_owner || user?.permissions?.includes("documents:search"));
  const canManageAccess = Boolean(
    user?.is_owner || user?.permissions?.includes("documents:manage_access")
  );
  const fileInput = useRef(null);
  const folderInput = useRef(null);
  const [uploadOpen, setUploadOpen] = useState(() => canUpload && searchParams.get("upload") === "1");
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [requireReview, setRequireReview] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [readingDrop, setReadingDrop] = useState(false);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploads, setUploads] = useState([]);
  const [filters, setFilters] = useState({ q: "", status: "", sort: "newest" });
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const documentView = useRef(null);
  const [uploadQueue, setUploadQueue] = useState([]);
  const [queueStatusError, setQueueStatusError] = useState("");
  const nextUploadKey = useRef(0);
  const cancelledUploadKeys = useRef(new Set());
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingIds, setDeletingIds] = useState([]);
  const [reindexingIds, setReindexingIds] = useState([]);
  const [inspector, setInspector] = useState(null);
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
  const [folderDelete, setFolderDelete] = useState(null);
  const [deletingFolderId, setDeletingFolderId] = useState(null);
  const [folderDeleteError, setFolderDeleteError] = useState("");

  // Department selection state
  const [departments, setDepartments] = useState([]);
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [loadingDepts, setLoadingDepts] = useState(true);

  const [notice, setNotice] = useState("");
  const [reindexError, setReindexError] = useState("");

  const fetchDocuments = useCallback((view, after, force = false) => {
    if (!view || view.controller.signal.aborted) return Promise.resolve();
    const { signal } = view.controller;
    const previous = view.request;
    if (previous && !after && !force) return previous;

    const job = (async () => {
      await previous;
      if (signal.aborted) return;
      try {
        const documents = [];
        let cursor = after;
        let warning = "";
        const pageCount = after ? 1 : view.loadedPages;

        for (let pageNumber = 0; pageNumber < pageCount; pageNumber += 1) {
          const page = await getDocumentsPage(cursor, view.filters, signal);
          documents.push(...page.documents);
          cursor = page.nextCursor;
          warning = page.warning || warning;
          if (!cursor) break;
        }
        if (signal.aborted) return;

        const items = documents.map((doc) => ({
          id: doc.id,
          filename: doc.filename,
          fileType: doc.file_type,
          departmentId: doc.department_id,
          departmentName: doc.department_name || doc.department?.name || "",
          folderPath: doc.folder_path || "",
          createdAt: doc.created_at,
          uploadedBy: doc.uploaded_by_email || doc.uploader?.email || "",
          source: doc.source_acl_source_id ? "Google Drive" : "Upload",
          state: doc.status,
          stage: doc.stage,
          allowedRoleIds: doc.allowed_role_ids || [],
          previewAvailable: doc.preview_available,
          processing: doc.status === "Processing",
          versionNumber: doc.version_number,
          isIndexed: doc.status === "Indexed",
          retryable: ["Failed", "Timed out"].includes(doc.status) || doc.stage?.startsWith("Re-index failed."),
          warning: doc.status === "Indexed" && doc.stage !== "Complete"
            ? (doc.stage || "").replace(/\s*Page routing:[^.]*\./gi, "").trim() || null
            : null,
          progress: doc.progress,
        }));
        setUploads((current) => {
          if (!after) return items;
          const byId = new Map(current.map((item) => [item.id, item]));
          for (const item of items) byId.set(item.id, item);
          return [...byId.values()];
        });
        if (after) view.loadedPages += 1;
        setNextCursor(cursor ?? null);
        setLoadError(warning);
      } catch (err) {
        if (!signal.aborted) setLoadError(err.message || "Failed to load documents");
      } finally {
        if (!signal.aborted) setDocumentsLoading(false);
      }
    })();
    view.request = job;
    return job.finally(() => {
      if (view.request === job) view.request = null;
    });
  }, []);

  const refreshDocuments = useCallback(() => fetchDocuments(documentView.current, undefined, true), [fetchDocuments]);

  function updateFilters(next) {
    setDocumentsLoading(true);
    setLoadingMore(false);
    setNextCursor(null);
    setFilters(next);
  }

  async function loadMoreDocuments() {
    if (!nextCursor || loadingMore) return;
    const view = documentView.current;
    setLoadingMore(true);
    try {
      await fetchDocuments(view, nextCursor);
    } finally {
      if (documentView.current === view) setLoadingMore(false);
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

  const refreshFolders = useCallback(async () => {
    if (!canManageAccess && !canDelete) return;
    try {
      const result = await getDocumentFolders();
      setFolders(result.folders || []);
      setFoldersError("");
    } catch (error) {
      setFoldersError(error.message || "Could not load folders.");
    }
  }, [canManageAccess, canDelete]);

  useEffect(() => {
    refreshFolders();
  }, [refreshFolders]);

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
  const uploadRoleIds = canManageAccess ? selectedScopedRoleIds : [user?.role_id].filter(Boolean);
  const loadDepartments = useCallback(async () => {
    setLoadingDepts(true);
    try {
      const deptRes = await getDepartments().catch(() => ({
        departments: user?.department_id ? [{ id: user.department_id, name: user.department }] : [],
      }));
      const access = user?.department_ids || [user?.department_id];
      const depts = (deptRes.departments || []).filter((department) => canManageAccess || access.includes(department.id));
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
  }, [canManageAccess, user]);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    const view = { controller: new AbortController(), filters, loadedPages: 1, request: null };
    documentView.current = view;
    const first = window.setTimeout(() => fetchDocuments(view), filters.q ? 250 : 0);
    const interval = window.setInterval(() => fetchDocuments(view), 5000);
    return () => {
      view.controller.abort();
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [fetchDocuments, filters]);

  const trackedUploads = uploadQueue.filter(({ phase }) => phase === "indexing").map(({ key, documentId }) => [key, documentId]);
  const trackedUploadSnapshot = JSON.stringify(trackedUploads);

  useEffect(() => {
    if (trackedUploadSnapshot === "[]" || !canUpload) return;
    const entries = JSON.parse(trackedUploadSnapshot);
    const ids = [...new Set(entries.map(([, documentId]) => documentId))];
    const keys = entries.map(([key]) => key);
    const controller = new AbortController();
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const documents = await getUploadQueueStatus(ids, controller.signal);
        if (!controller.signal.aborted) {
          setQueueStatusError("");
          setUploadQueue((current) => reconcileUploadQueue(current, keys, documents));
        }
      } catch (error) {
        if (!controller.signal.aborted) setQueueStatusError(error.message || "Could not load indexing status.");
      } finally {
        polling = false;
      }
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [canUpload, trackedUploadSnapshot]);

  async function uploadFiles(files, roleIds) {
    if (!canUpload || !files.length || uploadingFiles || readingDrop) return;

    if (!selectedDeptId) {
      setUploadError("Please select a department before uploading files.");
      return;
    }
    if (!roleIds.length || (canManageAccess && rolesError)) {
      setUploadError(rolesError || "Select at least one allowed role before uploading.");
      return;
    }

    setUploadError("");
    setNotice("");
    setQueueStatusError("");
    setUploadingFiles(true);
    setUploadOpen(false);
    setPendingFiles([]);

    const newItems = files.map(({ file, folderPath }) => ({
      key: ++nextUploadKey.current,
      file,
      filename: file.name,
      folderPath,
    }));
    setUploadQueue((prev) => [
      ...newItems.map(({ key, filename }) => ({ key, filename, phase: "uploading", status: "Waiting to upload", progress: 0 })),
      ...prev,
    ]);

    let draftsSaved = 0;
    let accessUpdated = 0;
    try {
      for (const item of newItems) {
        const update = (changes) => setUploadQueue((current) =>
          current.map((row) => row.key === item.key ? { ...row, ...changes } : row));
        while (!cancelledUploadKeys.current.has(item.key)) {
          try {
            update({ status: "Uploading", progress: 0 });
            let result;
            try {
              result = await uploadDocument(
                item.file, (progress) => update({ progress }), roleIds, selectedDeptId, item.folderPath, requireReview
              );
            } catch (error) {
              if (error.code !== "DOCUMENT_REPLACEMENT_CONFIRMATION_REQUIRED" || !error.documentId) throw error;
              const confirmationMessage = requireReview
                ? `"${item.filename}" matches an existing document. Submit a replacement draft? The existing document stays unchanged until approval.`
                : `"${item.filename}" matches an existing document. Replace it and update its role access?`;
              if (!window.confirm(confirmationMessage)) {
                update({ phase: "failed", error: "Replacement cancelled; the existing document was not changed." });
                break;
              }
              result = await uploadDocument(
                item.file, (progress) => update({ progress }), roleIds, selectedDeptId, item.folderPath,
                requireReview, error.documentId
              );
            }
            if (result?.disposition === "draft_saved" || result?.disposition === "unchanged" ||
                result?.disposition === "access_updated") {
              if (result.disposition === "draft_saved") draftsSaved += 1;
              if (result.permissions_changed) accessUpdated += 1;
              setUploadQueue((current) => current.filter((row) => row.key !== item.key));
            } else if (result?.document_id) {
              update({
                documentId: result.document_id,
                phase: "indexing",
                status: result.stage || "Queued for indexing",
                progress: result.progress ?? 0,
              });
            } else {
              update({ phase: "failed", error: "The upload response did not include a document ID." });
            }
            break;
          } catch (error) {
            if (cancelledUploadKeys.current.has(item.key)) break;
            if (isUploadRateLimit(error)) {
              update({ status: "Waiting for upload slot", progress: 0 });
              await new Promise((resolve) => window.setTimeout(resolve, uploadRetryDelayMs(error)));
            } else {
              update({ phase: "failed", error: error.message || "Upload failed" });
              break;
            }
          }
        }
      }
      const notices = [];
      if (draftsSaved) notices.push(draftsSaved === 1 ? "1 draft submitted for review." : `${draftsSaved} drafts submitted for review.`);
      if (accessUpdated) notices.push(accessUpdated === 1 ? "1 document's role access was updated." : `${accessUpdated} documents' role access was updated.`);
      if (notices.length) setNotice(notices.join(" "));
      await Promise.all([refreshDocuments(), refreshFolders()]);
    } finally {
      for (const { key } of newItems) cancelledUploadKeys.current.delete(key);
      setUploadingFiles(false);
    }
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
    setPendingFiles(selectedDocumentFiles(filesList));
    setUploadError("");
  }

  function handleFileInputChange(event) {
    if (event.target.files) {
      handleFiles(event.target.files);
    }
  }

  async function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    if (!canUpload || uploadingFiles || readingDrop) return;
    setUploadError("");
    setReadingDrop(true);
    try {
      const files = await droppedDocumentFiles(event.dataTransfer);
      setPendingFiles(files);
      if (!files.length) setUploadError("This drop did not contain any files.");
    } catch (error) {
      setUploadError(error.message || "Could not read the dropped folder.");
    } finally {
      setReadingDrop(false);
    }
  }

  async function handleDelete(document) {
    if (!window.confirm(`Delete "${document.filename}" and remove it from search?`)) return;
    setDeletingIds((prev) => [...prev, document.id]);
    setDeleteError("");
    setNotice("");
    try {
      const result = await deleteDocument(document.id);
      setUploads((current) => current.filter((u) => u.id !== document.id));
      setNotice(result.index_sync_pending
        ? "Document deleted. Search index cleanup queued."
        : "Document deleted and removed from the search index.");
      await Promise.all([refreshDocuments(), refreshFolders()]);
    } catch (err) {
      setDeleteError(err.message || "Delete failed");
    } finally {
      setDeletingIds((prev) => prev.filter((id) => id !== document.id));
    }
  }

  function confirmFolderDelete(folder) {
    setFolderDelete(folder);
    setFolderDeleteError("");
  }

  async function handleFolderDelete() {
    if (!folderDelete || deletingFolderId) return;
    setDeletingFolderId(folderDelete.id);
    setFolderDeleteError("");
    setNotice("");
    try {
      const result = await deleteDocumentFolder(folderDelete.id);
      setFolderDelete(null);
      setNotice(result.index_sync_pending
        ? "Folder and files deleted. Search index cleanup queued."
        : "Folder deleted.");
      await Promise.all([refreshDocuments(), refreshFolders()]);
    } catch (error) {
      setFolderDeleteError(error.message || "Could not delete the folder.");
    } finally {
      setDeletingFolderId(null);
    }
  }

  async function handleReindex(documents) {
    const label = documents.length === 1 ? `"${documents[0].filename}"` : `${documents.length} documents`;
    if (!window.confirm(`Reindex ${label}? This will replace the existing search index for the selection.`)) return false;
    setReindexError("");
    setNotice("");
    const ids = new Set(documents.map(({ id }) => id));
    setReindexingIds((current) => [...current, ...ids]);
    const failures = [];
    try {
      for (const { id, filename } of documents) {
        try { await reindexDocument(id); }
        catch (failure) { failures.push(`${filename} (${failure.message || "indexing request failed"})`); }
      }
      const queued = documents.length - failures.length;
      if (queued) setNotice(`${queued} ${queued === 1 ? "document was" : "documents were"} queued for indexing.`);
      if (failures.length) setReindexError("Could not queue " + failures.join(", "));
      await refreshDocuments();
    } finally {
      setReindexingIds((current) => current.filter((id) => !ids.has(id)));
    }
    return failures.length === 0;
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
    <PageTransition className="page-stack max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Documents</h1>
          <p className="text-sm text-secondary">
            Upload, organize, and manage role-scoped knowledge base documents.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(canUpload || canManageAccess) && (
            <Button type="button" variant="secondary" onClick={() => setReviewOpen(true)}>Document reviews</Button>
          )}
          {canSearch && (canUpload || canManageAccess) && (
            <Button type="button" variant="secondary" onClick={() => setRequestsOpen(true)}>Access requests</Button>
          )}
          {canUpload && (
            <Button type="button" variant="secondary" onClick={() => setCanvasOpen(true)}>Knowledge canvas</Button>
          )}
          {canUpload && (
            <Button type="button" aria-expanded={uploadOpen} aria-controls="document-upload-panel"
              aria-haspopup="dialog" disabled={uploadingFiles || readingDrop} onClick={() => setUploadOpen(true)}>
              <UploadIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
              Upload files or folders
            </Button>
          )}
        </div>
      </div>

      {canvasOpen && (
        <KnowledgeCanvas user={user} departments={departments} roles={roles} canManageAccess={canManageAccess}
          onClose={() => setCanvasOpen(false)} onPublish={() => refreshDocuments()} />
      )}

      {reviewOpen && <DocumentReviews onClose={() => setReviewOpen(false)} onApproved={refreshDocuments} />}

      {requestsOpen && <AccessRequestInbox onClose={() => setRequestsOpen(false)} />}
      {notice && (
        <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />
      )}
      {/* Upload Dropzone */}
      {canUpload && uploadOpen && (
        <Modal title="Upload files or folders" className="max-w-3xl"
          busy={uploadingFiles || readingDrop} onClose={() => setUploadOpen(false)}>
          <div id="document-upload-panel" className="max-h-[calc(100dvh-12rem)] space-y-4 overflow-y-auto pr-1">
          <div className="mb-3 flex flex-wrap items-start gap-3">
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
                <Select
                  id="dept-select"
                  value={selectedDeptId}
                  onChange={(event) => {
                    const departmentId = event.target.value;
                    setSelectedDeptId(departmentId);
                    if (!canManageAccess) return;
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
                >
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name} {dept.workspace?.name ? `(${dept.workspace.name})` : ""}
                    </option>
                  ))}
                </Select>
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
          <label className="mb-3 flex items-center gap-2 text-sm text-secondary">
            <input type="checkbox" checked={requireReview} disabled={uploadingFiles}
              onChange={(event) => setRequireReview(event.target.checked)} />
            Save as drafts for review
          </label>
          {uploadError && <StatusBanner tone="error" message={uploadError} className="mb-3" onDismiss={() => setUploadError("")} />}
          <label
            className="block cursor-pointer rounded-xl border border-dashed border-control bg-rail transition-colors duration-150 hover:bg-subtle focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
            onDragOver={(event) => {
              event.preventDefault();
              if (!readingDrop && !uploadingFiles) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.csv,.txt,.pptx,.md,.markdown,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tiff,.tif"
              className="sr-only"
              disabled={readingDrop || uploadingFiles}
              onChange={handleFileInputChange}
            />
            <div className="flex flex-col items-center gap-1 px-4 py-5 text-center">
              {readingDrop ? (
                <p role="status" className="text-sm font-medium text-content">Reading files and folders…</p>
              ) : dragging ? (
                <p className="text-sm font-medium text-accent">Drop files or folders here</p>
              ) : (
                <p className="text-sm font-medium text-content">
                  Choose files or drop files and folders here
                </p>
              )}
              <p className="text-xs text-muted">
                Supports multiple files: PDF, DOCX, XLSX, CSV, TXT, PPTX, Markdown, Images (PNG, JPG, WEBP, GIF, BMP, TIFF) — up to 50 MB each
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
              accept=".pdf,.docx,.xlsx,.csv,.txt,.pptx,.md,.markdown,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tiff,.tif"
              className="sr-only"
              disabled={readingDrop || uploadingFiles}
              onChange={handleFileInputChange}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={readingDrop || uploadingFiles}
              onClick={() => folderInput.current?.click()}
            >
              <FolderUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Select a folder
            </Button>
            <p className="text-xs text-muted">
              Files keep their folder paths.
            </p>
          </div>
          {pendingFiles.length > 0 && (
            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 text-xs font-medium text-content">
                Selected files ({pendingFiles.length})
              </p>
              <ul className="mb-3 max-h-24 overflow-auto text-xs text-muted">
                {pendingFiles.map(({ file, folderPath }, index) => (
                  <li key={`${file.name}-${index}`} className="truncate">{folderPath ? `${folderPath}/` : ""}{file.name}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-4 border-t border-line pt-4">
            <div className="mb-2">
              <h3 className="text-sm font-medium text-content">Allowed Roles</h3>
              <p className="text-xs text-muted">
                These roles can read new files and folders in the selected department.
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
                <fieldset className="flex flex-col gap-2.5">
                  <legend className="sr-only">Select roles that can access these documents</legend>
                  <Checkbox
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
                    label="Select all"
                  />
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {rolesForSelectedDepartment.map((role) => (
                      <Checkbox
                        key={role.id}
                        checked={role.is_owner || selectedScopedRoleIds.includes(role.id)}
                        disabled={role.is_owner}
                        onChange={() =>
                          setSelectedRoleIds((current) =>
                            current.includes(role.id)
                              ? current.filter((id) => id !== role.id)
                              : [...current, role.id]
                          )
                        }
                        label={`${role.name}${role.scope === "department" ? ` (${departments.find((department) => department.id === role.department_id)?.name || "Department"})` : ""}`}
                      />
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
                readingDrop ||
                uploadingFiles ||
                !selectedDeptId ||
                !uploadRoleIds.length ||
                (canManageAccess &&
                  (rolesLoading || rolesError || !rolesForSelectedDepartment.length))
              )}
              className="mt-4"
              onClick={() => uploadFiles(pendingFiles, uploadRoleIds)}
            >
              {uploadingFiles
                ? "Uploading…"
                : `Upload${pendingFiles.length ? ` ${pendingFiles.length} selected file${pendingFiles.length === 1 ? "" : "s"}` : ""}`}
            </Button>
          </div>
          </div>
        </Modal>
      )}

      {/* Upload Queue Progress */}
      {uploadQueue.length > 0 && (
        <Card className="divide-y divide-line overflow-hidden">
          <div className="flex items-center justify-between gap-2 bg-subtle px-4 py-3">
            <h3 className="text-sm font-semibold text-content">
              Upload queue
            </h3>
            <button
              type="button"
              onClick={() => {
                cancelledUploadKeys.current = new Set(uploadQueue.map((item) => item.key));
                setUploadQueue([]);
              }}
              className="text-xs text-muted hover:text-content"
            >
              Clear
            </button>
          </div>
          {trackedUploads.length > 0 && queueStatusError && (
            <StatusBanner tone="warning" message={queueStatusError} className="m-3" />
          )}
          {uploadQueue.map((item) => (
            <div key={item.key} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <span className="max-w-full truncate font-mono font-medium text-content sm:max-w-sm">{item.filename}</span>
              <div className="flex items-center gap-3">
                {item.error ? (
                  <span className="text-danger">{item.error}</span>
                ) : (
                  <span className="text-muted">{item.status}{item.progress > 0 && ` · ${item.progress}%`}</span>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}

      {deleteError && <StatusBanner tone="error" message={deleteError} onDismiss={() => setDeleteError("")} />}
      {reindexError && <StatusBanner tone="error" message={reindexError} onDismiss={() => setReindexError("")} />}

      {/* Documents List */}
      <DocumentLibrary
        documents={uploads}
        folders={folders}
        departments={departments}
        filters={filters}
        setFilters={updateFilters}
        loading={documentsLoading}
        loadError={loadError}
        foldersError={foldersError}
        nextCursor={nextCursor}
        loadingMore={loadingMore}
        loadMore={loadMoreDocuments}
        actions={{
          preview: (document) => setInspector({ document, tab: "preview" }),
          versions: canSearch ? (document) => setInspector({ document, tab: "versions" }) : undefined,
          reindex: canReindex ? (document) => handleReindex([document]) : undefined,
          reindexMany: canReindex ? handleReindex : undefined,
          editAccess: canManageAccess ? (document) => setInspector({ document, tab: "permissions" }) : undefined,
          deleteDocument: canDelete ? handleDelete : undefined,
          editFolder: canManageAccess ? openFolderAccessEditor : undefined,
          deleteFolder: canDelete ? confirmFolderDelete : undefined,
        }}
        deletingIds={deletingIds}
        deletingFolderId={deletingFolderId}
        reindexingIds={reindexingIds}
      />

      {folderDelete && (
        <ModalBackdrop>
          <Card role="alertdialog" aria-modal="true" aria-labelledby="delete-folder-title"
            aria-describedby="delete-folder-description" className="w-full max-w-md space-y-3 p-4 sm:p-5"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !deletingFolderId) setFolderDelete(null);
            }}>
            <h2 id="delete-folder-title" className="text-lg">Delete folder?</h2>
            <p id="delete-folder-description" className="text-sm wrap-anywhere text-muted">
              Delete <strong className="text-content">{folderDelete.relative_path}</strong>, its subfolders, and all files inside?
              This also removes their search index entries.
            </p>
            {folderDeleteError && <p role="alert" className="notice notice-error">{folderDeleteError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" autoFocus disabled={Boolean(deletingFolderId)}
                onClick={() => setFolderDelete(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" disabled={Boolean(deletingFolderId)} onClick={handleFolderDelete}>
                {deletingFolderId ? "Deleting…" : "Delete folder"}
              </Button>
            </div>
          </Card>
        </ModalBackdrop>
      )}

      {inspector && (
        <DocumentInspector
          key={inspector.document.id}
          document={uploads.find((item) => item.id === inspector.document.id) || inspector.document}
          initialTab={inspector.tab}
          options={uploads.filter((item) => item.id !== inspector.document.id && item.isIndexed && item.versionNumber)}
          canSearch={canSearch}
          canEditVersions={canReindex && inspector.document.isIndexed}
          onEditAccess={canManageAccess ? openAccessEditor : undefined}
          onClose={() => { if (!accessSaving) { setInspector(null); setAccessEdit(null); } }}
          permissionsForm={accessEdit ? (
            <form onSubmit={saveDocumentAccess} className="flex flex-col gap-4 px-4 py-3">
              <Select
                label="Department"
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
                required
              >
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>{department.name}</option>
                ))}
              </Select>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-xs font-medium text-secondary">Allowed Roles</legend>
                {rolesLoading && <p className="text-xs text-muted">Loading roles…</p>}
                {rolesError && <StatusBanner tone="error" message={rolesError} />}
                {rolesForAccessDepartment.map((role) => (
                  <Checkbox
                    key={role.id}
                    checked={role.is_owner || accessRoleIds.includes(role.id)}
                    disabled={role.is_owner}
                    onChange={() =>
                      setAccessRoleIds((current) =>
                        current.includes(role.id)
                          ? current.filter((id) => id !== role.id)
                          : [...current, role.id]
                      )
                    }
                    label={role.name}
                  />
                ))}
                {!rolesForAccessDepartment.length && !rolesLoading && !rolesError && (
                  <p className="text-xs text-muted">
                    No roles are available for this department.
                  </p>
                )}
              </fieldset>
              {accessError && <StatusBanner tone="error" message={accessError} />}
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
          ) : null}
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
                <legend className="mb-1 text-xs font-medium text-secondary">Allowed roles</legend>
                {roles.filter((role) =>
                  role.scope !== "department" || role.department_id === folderAccessEdit.department_id
                ).map((role) => (
                  <Checkbox
                    key={role.id}
                    checked={role.is_owner || folderAccessRoleIds.includes(role.id)}
                    disabled={role.is_owner || role.id === user?.role_id}
                    onChange={() => setFolderAccessRoleIds((current) =>
                      current.includes(role.id)
                        ? current.filter((id) => id !== role.id)
                        : [...current, role.id]
                    )}
                    label={`${role.name}${role.scope === "department" ? " · department role" : ""}`}
                  />
                ))}
              </fieldset>
              {folderAccessError && <StatusBanner tone="error" message={folderAccessError} />}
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

    </PageTransition>
  );
}
