import type { Department, OrganizationRole, Workspace } from "../lib/viewTypes";
import type { ChangeEvent, DragEvent, FormEvent } from "react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  apiFetch,
  createDepartment,
  deleteDocument,
  getDepartments,
  getDocuments,
  getOrganizationRoles,
  reindexDocument,
  updateDocumentAccess,
  uploadDocument,
} from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import DocumentPreview from "../components/documents/DocumentPreview";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";

interface DocumentRecord {
  id: string;
  filename: string;
  file_type: string;
  department_id: string;
  department_name?: string;
  department?: Pick<Department, "name">;
  allowed_role_ids?: string[];
  preview_available?: boolean;
  status: string;
  stage?: string;
  chunk_count?: number;
  progress?: number;
}

interface UploadRow {
  id: string;
  filename: string;
  fileType: string;
  departmentId: string;
  departmentName: string;
  allowedRoleIds: string[];
  previewAvailable?: boolean;
  processing: boolean;
  status: string;
  progress?: number;
}

interface QueueItem {
  key: string;
  filename: string;
  status: string;
  progress: number;
  error: string | null;
}

// The JavaScript client infers a zero-argument callback from its default.
type UploadDocument = (
  file: File,
  onProgress: (percent: number) => void,
  allowedRoleIds: string[],
  departmentId?: string,
) => Promise<unknown>;

export default function Upload() {
  const { user } = useAuth();
  const canUpload = Boolean(user?.is_owner || user?.permissions?.includes("documents:upload"));
  const canDelete = Boolean(user?.is_owner || user?.permissions?.includes("documents:delete"));
  const canReindex = Boolean(user?.is_owner || user?.permissions?.includes("documents:reindex"));
  const canManageAccess = Boolean(
    user?.is_owner || user?.permissions?.includes("documents:manage_access")
  );
  const canManageDepts = Boolean(
    user?.is_owner ||
      user?.permissions?.includes("departments:manage") ||
      user?.permissions?.includes("workspace:manage")
  );

  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [uploadQueue, setUploadQueue] = useState<QueueItem[]>([]);
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [reindexingIds, setReindexingIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ documentId: string; filename: string; fileType: string } | null>(null);
  const [roles, setRoles] = useState<OrganizationRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState("");
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>(
    user?.role_id ? [user.role_id] : []
  );
  const [accessEdit, setAccessEdit] = useState<UploadRow | null>(null);
  const [accessRoleIds, setAccessRoleIds] = useState<string[]>([]);
  const [accessDepartmentId, setAccessDepartmentId] = useState("");
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState("");

  // Department selection state
  const [departments, setDepartments] = useState<Department[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState("");
  const [loadingDepts, setLoadingDepts] = useState(true);

  // Create department modal state
  const [showCreateDeptModal, setShowCreateDeptModal] = useState(false);
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptDesc, setNewDeptDesc] = useState("");
  const [newDeptWsId, setNewDeptWsId] = useState("");
  const [creatingDept, setCreatingDept] = useState(false);
  const [createDeptError, setCreateDeptError] = useState("");
  const [notice, setNotice] = useState("");
  const [reindexError, setReindexError] = useState("");

  const refreshDocuments = useCallback(async () => {
    try {
      const result = await getDocuments();
      setUploads(
        result.documents.map((doc: DocumentRecord) => ({
          id: doc.id,
          filename: doc.filename,
          fileType: doc.file_type,
          departmentId: doc.department_id,
          departmentName: doc.department_name || doc.department?.name || "",
          allowedRoleIds: doc.allowed_role_ids || [],
          previewAvailable: doc.preview_available,
          processing: doc.status === "Processing",
          status:
            doc.status === "Processing"
              ? doc.stage || "Processing..."
              : doc.status === "Failed" || doc.status === "Timed out"
              ? `${doc.status}: ${doc.stage}`
              : doc.status === "Indexed"
              ? `Indexed (${doc.chunk_count} chunks)`
              : doc.status,
          progress: doc.progress,
        }))
      );
      setLoadError(result.warning || "");
    } catch (err) {
      setLoadError((err as Error).message || "Failed to load documents");
    }
  }, []);

  useEffect(() => {
    if (!canManageAccess) return;

    let active = true;
    setRolesLoading(true);
    setRolesError("");
    getOrganizationRoles()
      .then((result) => {
        if (!active) return;
        const availableRoles: OrganizationRole[] = result.roles || [];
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

  const loadDepartments = useCallback(async () => {
    setLoadingDepts(true);
    try {
      const [deptRes, wsRes] = await Promise.all([
        getDepartments().catch(() => ({ departments: [] })),
        apiFetch("/admin/workspaces").catch(() => ({ workspaces: [] })),
      ]);
      const depts: Department[] = deptRes.departments || [];
      setDepartments(depts);
      setWorkspaces(wsRes.workspaces || []);

      if (wsRes.workspaces?.length && !newDeptWsId) {
        setNewDeptWsId(wsRes.workspaces[0].id);
      }

      // Default selected department to user's assigned department or first available
      if (depts.length > 0) {
        const userDeptExists = depts.some((d) => d.id === user?.department_id);
        setSelectedDeptId((prev) => prev || (userDeptExists ? user!.department_id! : depts[0].id));
      }
    } catch (err) {
      console.error("Failed to load departments:", err);
    } finally {
      setLoadingDepts(false);
    }
  }, [newDeptWsId, user?.department_id]);

  useEffect(() => {
    loadDepartments();
    refreshDocuments();
    const intervalId = window.setInterval(refreshDocuments, 5000);
    return () => window.clearInterval(intervalId);
  }, [loadDepartments, refreshDocuments]);

  async function handleCreateDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!newDeptName.trim()) {
      setCreateDeptError("Department name is required");
      return;
    }
    setCreatingDept(true);
    setCreateDeptError("");
    try {
      const { department } = await createDepartment({
        name: newDeptName.trim(),
        description: newDeptDesc.trim() || undefined,
        workspace_id: newDeptWsId || undefined,
      });
      setDepartments((prev) => [...prev, department]);
      setSelectedDeptId(department.id);
      setNotice(`Department "${department.name}" created and selected.`);
      setNewDeptName("");
      setNewDeptDesc("");
      setShowCreateDeptModal(false);
    } catch (err) {
      setCreateDeptError((err as Error).message || "Failed to create department");
    } finally {
      setCreatingDept(false);
    }
  }

  async function uploadFiles(files: File[], roleIds: string[]) {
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
      status: "Uploading...",
      progress: 0,
      error: null,
    }));
    setUploadQueue((prev) => [...newItems, ...prev]);

    // Process files sequentially
    for (const item of newItems) {
      try {
        await (uploadDocument as UploadDocument)(
          item.file,
          (pct) => {
            setUploadQueue((q) =>
              q.map((x) => (x.key === item.key ? { ...x, progress: pct } : x))
            );
          },
          roleIds,
          selectedDeptId || undefined
        );
        setUploadQueue((q) =>
          q.map((x) =>
            x.key === item.key
              ? { ...x, status: "Uploaded successfully", progress: 100 }
              : x
          )
        );
      } catch (err) {
        setUploadQueue((q) =>
          q.map((x) =>
            x.key === item.key
              ? { ...x, status: "Failed", error: (err as Error).message || "Upload failed" }
              : x
          )
        );
      }
    }

    if (fileInput.current) fileInput.current.value = "";
    setPendingFiles([]);
    await refreshDocuments();
    setUploadingFiles(false);
  }

  function handleFiles(filesList: FileList) {
    const files = Array.from(filesList);
    setPendingFiles(files);
    setLoadError("");
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      handleFiles(event.target.files);
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files) {
      handleFiles(event.dataTransfer.files);
    }
  }

  async function handleDelete(document: UploadRow) {
    if (!window.confirm(`Delete "${document.filename}"?`)) return;
    setDeletingIds((prev) => [...prev, document.id]);
    setDeleteError("");
    try {
      await deleteDocument(document.id);
      setUploads((current) => current.filter((u) => u.id !== document.id));
    } catch (err) {
      setDeleteError((err as Error).message || "Delete failed");
    } finally {
      setDeletingIds((prev) => prev.filter((id) => id !== document.id));
    }
  }

  async function handleReindex(document: UploadRow) {
    if (!window.confirm(`Reindex "${document.filename}"? Its current search index will be replaced.`)) {
      return;
    }
    setReindexError("");
    setNotice("");
    setReindexingIds((current) => [...current, document.id]);
    try {
      await reindexDocument(document.id);
      setNotice(`"${document.filename}" was reindexed successfully.`);
      await refreshDocuments();
    } catch (err) {
      setReindexError((err as Error).message || `Failed to reindex "${document.filename}".`);
      await refreshDocuments();
    } finally {
      setReindexingIds((current) => current.filter((id) => id !== document.id));
    }
  }

  function openAccessEditor(document: UploadRow) {
    setAccessEdit(document);
    setAccessRoleIds(document.allowedRoleIds);
    setAccessDepartmentId(document.departmentId);
    setAccessError("");
  }

  async function saveDocumentAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accessEdit || !accessRoleIds.length || !accessDepartmentId) {
      setAccessError("Choose a department and at least one allowed role.");
      return;
    }
    setAccessSaving(true);
    setAccessError("");
    try {
      await updateDocumentAccess(accessEdit.id, {
        allowed_role_ids: accessRoleIds,
        department_id: accessDepartmentId,
      });
      setNotice(`Access updated for "${accessEdit.filename}".`);
      setAccessEdit(null);
      await refreshDocuments();
    } catch (error) {
      setAccessError((error as Error).message || "Failed to update document access.");
    } finally {
      setAccessSaving(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-4xl">
      {/* Header */}
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Upload documents</h1>
        <p className="text-sm text-muted">
          Upload PDF, DOCX, XLSX, or TXT documents. Documents are indexed and linked to your selected department.
        </p>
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

      {/* Department Selector Section */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="dept-select" className="text-sm font-medium text-content">
              Department:
            </label>
            {loadingDepts ? (
              <span className="text-xs text-muted">Loading departments…</span>
            ) : departments.length === 0 ? (
              <span className="text-xs text-danger">No departments found.</span>
            ) : (
              <select
                id="dept-select"
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="form-control"
              >
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} {dept.workspace?.name ? `(${dept.workspace.name})` : ""}
                  </option>
                ))}
              </select>
            )}
            {selectedDeptId && departments.length > 0 && (
              <span className="text-xs text-muted">
                {departments.find((d) => d.id === selectedDeptId)?.description || ""}
              </span>
            )}
          </div>

          {canManageDepts && (
            <Button
              type="button"
              variant="secondary"
              className="text-xs py-1 px-3"
              onClick={() => {
                setCreateDeptError("");
                setShowCreateDeptModal(true);
              }}
            >
              + Create department
            </Button>
          )}
        </div>
      </Card>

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
            {selectedDeptId && departments.length > 0 && (
              <span className="mt-2 rounded-full bg-background px-3 py-1 text-xs text-content border border-line">
                Uploading to: <strong>{departments.find((d) => d.id === selectedDeptId)?.name}</strong>
              </span>
            )}
          </div>
        </label>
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
              Department authorization and allowed roles are separate checks. A user needs both.
            </p>
          </div>
          {canManageAccess ? (
            rolesLoading ? (
              <p className="text-xs text-muted">Loading organization roles…</p>
            ) : rolesError ? (
              <p role="alert" className="text-xs text-danger">{rolesError}</p>
            ) : roles.length === 0 ? (
              <p className="text-xs text-danger">No roles are available; uploads are disabled.</p>
            ) : (
              <fieldset className="flex flex-col gap-2">
                <legend className="sr-only">Select roles that can access these documents</legend>
                <label className="flex items-center gap-2 text-xs font-medium text-content">
                  <input
                    type="checkbox"
                    checked={selectedRoleIds.length === roles.length}
                    onChange={(event) =>
                      setSelectedRoleIds(event.target.checked ? roles.map((role) => role.id) : [])
                    }
                  />
                  Select all
                </label>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {roles.map((role) => (
                    <label key={role.id} className="flex items-center gap-2 text-xs text-content">
                      <input
                        type="checkbox"
                        checked={selectedRoleIds.includes(role.id)}
                        onChange={() =>
                          setSelectedRoleIds((current) =>
                            current.includes(role.id)
                              ? current.filter((id) => id !== role.id)
                              : [...current, role.id]
                          )
                        }
                      />
                      {role.name}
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
              !selectedRoleIds.length ||
              (canManageAccess && (rolesLoading || rolesError || !roles.length))
            ) as boolean}
            className="mt-4"
            onClick={() => uploadFiles(pendingFiles, selectedRoleIds)}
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
                  <span className="rounded-md border border-line bg-subtle px-2 py-1 font-mono text-xs font-medium text-muted uppercase">
                    {upload.fileType}
                  </span>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="text-xs text-muted">{upload.status}</span>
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
                      {reindexingIds.includes(upload.id) ? "Reindexing…" : "Reindex"}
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

      {/* Document Preview Modal */}
      {preview && (
        <DocumentPreview
          documentId={preview.documentId}
          filename={preview.filename}
          fileType={preview.fileType}
          onClose={() => setPreview(null)}
        />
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
                  onChange={(event) => setAccessDepartmentId(event.target.value)}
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
                {roles.map((role) => (
                  <label key={role.id} className="flex items-center gap-2 text-sm text-content">
                    <input
                      type="checkbox"
                      checked={accessRoleIds.includes(role.id)}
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

      {/* Create Department Modal */}
      {showCreateDeptModal && (
        <ModalBackdrop>
          <Card className="flex w-full max-w-md flex-col max-h-[calc(100dvh-3rem)] gap-4 overflow-y-auto p-4 sm:p-6">
            <div className="border-b border-line pb-2">
              <h2 className="text-lg text-content">Create new department</h2>
              <p className="text-xs text-muted">
                Add a department to organize documents and users.
              </p>
            </div>

            <form onSubmit={handleCreateDepartment} className="flex flex-col gap-4">
              {workspaces.length > 1 && (
                <label className="flex flex-col gap-1 text-xs font-medium text-content">
                  Workspace
                  <select
                    value={newDeptWsId}
                    onChange={(e) => setNewDeptWsId(e.target.value)}
                    className="form-control"
                  >
                    {workspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex flex-col gap-1 text-xs font-medium text-content">
                Department name
                <input
                  required
                  maxLength={80}
                  value={newDeptName}
                  onChange={(e) => setNewDeptName(e.target.value)}
                  placeholder="e.g. Legal, Engineering, Marketing"
                  className="form-control"
                  autoFocus
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-content">
                Description (optional)
                <textarea
                  rows={2}
                  maxLength={240}
                  value={newDeptDesc}
                  onChange={(e) => setNewDeptDesc(e.target.value)}
                  placeholder="Brief summary of this department's function..."
                  className="form-control resize-none"
                />
              </label>

              {createDeptError && (
                <p role="alert" className="text-xs text-danger">
                  {createDeptError}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={creatingDept}
                  onClick={() => setShowCreateDeptModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={creatingDept || !newDeptName.trim()}>
                  {creatingDept ? "Creating…" : "Create & select"}
                </Button>
              </div>
            </form>
          </Card>
        </ModalBackdrop>
      )}
    </PageTransition>
  );
}
