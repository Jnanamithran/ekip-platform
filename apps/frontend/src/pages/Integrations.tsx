import type { Department, OrganizationRole, Workspace } from "../lib/viewTypes";
import type { FormEvent } from "react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import {
  apiFetch,
  createDepartment,
  disconnectDrive,
  getDepartments,
  getDriveConnection,
  getDriveConnectUrl,
  getDriveFiles,
  getDriveFolders,
  getOrganizationRoles,
  importDriveFiles,
} from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";

interface DriveItem {
  id: string;
  name: string;
  is_folder?: boolean;
  size?: string | number;
  modifiedTime?: string;
}

type DriveRole = Pick<OrganizationRole, "id" | "name" | "is_owner" | "scope" | "department_id">;
type SelectedRoleIds = (string | undefined)[];

interface ImportResult {
  file_id: string;
  filename?: string;
  status: "success" | "error";
  chunk_count?: number;
  error?: string;
}

interface RoleSelectorProps {
  filename: string;
  selected: SelectedRoleIds;
  onChange: (selection: SelectedRoleIds) => void;
  roles: DriveRole[];
  ownRoleId?: string;
  canManageAccess?: boolean;
}

const MAX_FILES_PER_IMPORT = 5;

function formatFileSize(bytes?: string | number) {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatModifiedTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function RoleSelector({
  filename,
  selected,
  onChange,
  roles,
  ownRoleId,
  canManageAccess,
}: RoleSelectorProps) {
  function toggle(roleId: string) {
    const next = selected.includes(roleId)
      ? selected.filter((id) => id !== roleId)
      : [...selected, roleId];
    onChange(next);
  }

  return (
    <div className="rounded-md border border-line bg-background p-3">
      <p className="mb-2 text-sm font-medium wrap-anywhere text-content">
        Who can search &ldquo;<span className="font-mono">{filename}</span>&rdquo;?
      </p>
      <div className="flex flex-wrap gap-3">
        {roles.map((role) => (
          <label key={role.id} className="flex cursor-pointer items-center gap-1.5 text-sm text-content">
            <input
              type="checkbox"
              checked={selected.includes(role.id)}
              disabled={!canManageAccess || role.id === ownRoleId}
              onChange={() => toggle(role.id)}
              className="h-4 w-4 rounded accent-accent"
            />
            {role.name}
          </label>
        ))}
        {roles.length === 0 && (
          <p className="text-xs text-muted">
            No organization-wide or department-specific roles are available for this department.
          </p>
        )}
      </div>
      {selected.length === 0 && (
        <p role="alert" className="mt-1 text-xs text-danger">
          Select at least one role.
        </p>
      )}
    </div>
  );
}

export default function Integrations() {
  const { user } = useAuth();
  const canManageDepts = Boolean(
    user?.is_owner ||
      user?.permissions?.includes("departments:manage") ||
      user?.permissions?.includes("workspace:manage")
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);
  const [driveFiles, setDriveFiles] = useState<DriveItem[]>([]);
  const [driveFolders, setDriveFolders] = useState<DriveItem[]>([]);
  const [folderStack, setFolderStack] = useState<DriveItem[]>([]);
  const [filePageToken, setFilePageToken] = useState<string | null>(null);
  const [folderPageToken, setFolderPageToken] = useState<string | null>(null);
  const [roles, setRoles] = useState<DriveRole[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [itemDepartments, setItemDepartments] = useState<Record<string, string>>({});
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<Record<string, boolean>>({});
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const [fileRoles, setFileRoles] = useState<Record<string, SelectedRoleIds>>({});
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState<ImportResult[]>([]);

  // Create Department Modal state
  const [showCreateDeptModal, setShowCreateDeptModal] = useState(false);
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptDesc, setNewDeptDesc] = useState("");
  const [newDeptWsId, setNewDeptWsId] = useState("");
  const [creatingDept, setCreatingDept] = useState(false);
  const [createDeptError, setCreateDeptError] = useState("");

  const [error, setError] = useState(() => {
    const status = searchParams.get("error");
    return status
      ? status === "access_denied"
        ? "Google Drive connection was not granted."
        : "Google Drive connection failed. Please try again."
      : "";
  });
  const [notice, setNotice] = useState(() =>
    searchParams.get("connected") === "google" ? "Google Drive connected." : ""
  );
  const [connecting, setConnecting] = useState(false);

  const loadItems = useCallback(async (parentId: string | null, filePage?: string | null, folderPage?: string | null) => {
    setLoadingFiles(true);
    setError("");
    try {
      const [filesResult, foldersResult] = await Promise.all([
        filePage !== undefined || folderPage === undefined
          ? getDriveFiles(parentId, filePage)
          : Promise.resolve(null),
        folderPage !== undefined || filePage === undefined
          ? getDriveFolders(parentId, folderPage)
          : Promise.resolve(null),
      ]);
      if (filesResult) {
        setDriveFiles((previous) =>
          filePage
            ? [...previous, ...(filesResult.files ?? [])]
            : filesResult.files ?? []
        );
        setFilePageToken(filesResult.next_page_token ?? null);
      }
      if (foldersResult) {
        setDriveFolders((previous) =>
          folderPage
            ? [...previous, ...(foldersResult.folders ?? [])]
            : foldersResult.folders ?? []
        );
        setFolderPageToken(foldersResult.next_page_token ?? null);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  const loadDepartmentsAndWorkspaces = useCallback(async () => {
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

      if (depts.length > 0) {
        const userDeptExists = depts.some((d) => d.id === user?.department_id);
        setSelectedDepartmentId((prev) => prev || (userDeptExists ? user!.department_id! : depts[0].id));
      }
    } catch (err) {
      console.error("Failed to load departments:", err);
    }
  }, [newDeptWsId, user?.department_id]);

  useEffect(() => {
    let active = true;
    const oauthStatus = searchParams.get("connected");
    const oauthError = searchParams.get("error");
    if (oauthStatus || oauthError) {
      setSearchParams({}, { replace: true });
    }
    getDriveConnection()
      .then(async (res) => {
        if (!active) return;
        const isConnected = Boolean(res.connected);
        setConnected(isConnected);
        if (isConnected) {
          const roleRequest =
            user?.is_owner || user?.permissions?.includes("documents:manage_access")
              ? getOrganizationRoles().then((result) =>
                  setRoles((result.roles ?? []).filter((role: OrganizationRole) => !role.scope_review_required))
                )
              : Promise.resolve(
                  setRoles([
                    {
                      id: user!.role_id!,
                      name: user!.role!,
                      is_owner: user!.is_owner,
                      scope: user!.role_scope,
                      department_id: user!.role_department_id,
                    },
                  ])
                );
          await Promise.all([
            loadItems(null),
            roleRequest,
            loadDepartmentsAndWorkspaces(),
          ]);
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [loadDepartmentsAndWorkspaces, loadItems, searchParams, setSearchParams, user]);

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
      setSelectedDepartmentId(department.id);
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

  const canManageAccess =
    Boolean(user?.is_owner) || user?.permissions?.includes("documents:manage_access");
  function getRolesForDepartment(departmentId: string) {
    return roles.filter(
      (role) => role.scope !== "department" || role.department_id === departmentId
    );
  }

  function getSelectedRolesForFile(fileId: string) {
    const departmentId = itemDepartments[fileId] || selectedDepartmentId;
    const availableRoleIds = new Set(
      getRolesForDepartment(departmentId).map((role) => role.id)
    );
    return (fileRoles[fileId] ?? [user?.role_id]).filter((roleId) =>
      availableRoleIds.has(roleId!)
    );
  }

  const ownRoleMissing = Object.entries(selectedFiles).some(
    ([fileId, selected]) =>
      selected && !getSelectedRolesForFile(fileId).includes(user?.role_id)
  );
  const emptyRoles = Object.entries(selectedFiles).some(
    ([fileId, selected]) =>
      selected && !getSelectedRolesForFile(fileId).length
  );
  const selectedEntries = Object.entries(selectedFiles).filter(([, selected]) => selected);
  const importDisabled =
    importing ||
    selectedEntries.length === 0 ||
    selectedEntries.length > MAX_FILES_PER_IMPORT ||
    emptyRoles ||
    ownRoleMissing;

  function selectionDefault() {
    return [user!.role_id];
  }

  function toggleSelection(item: DriveItem) {
    setSelectedFiles((previous) => ({ ...previous, [item.id]: !previous[item.id] }));
    if (item.is_folder) {
      setSelectedFolderIds((previous) =>
        previous.includes(item.id)
          ? previous.filter((id) => id !== item.id)
          : [...previous, item.id]
      );
    }
    setFileRoles((previous) =>
      previous[item.id] ? previous : { ...previous, [item.id]: selectionDefault() }
    );
    if (!itemDepartments[item.id] && selectedDepartmentId) {
      setItemDepartments((prev) => ({ ...prev, [item.id]: selectedDepartmentId }));
    }
  }

  function openFolder(folder: DriveItem) {
    setFolderStack((previous) => [...previous, folder]);
    setDriveFiles([]);
    setDriveFolders([]);
    loadItems(folder.id);
  }

  function navigateToFolder(index: number) {
    const nextStack = folderStack.slice(0, index + 1);
    const parentId = nextStack.length ? nextStack[nextStack.length - 1].id : null;
    setFolderStack(nextStack);
    setDriveFiles([]);
    setDriveFolders([]);
    loadItems(parentId);
  }

  async function connectDrive() {
    setConnecting(true);
    setError("");
    try {
      const res = await getDriveConnectUrl();
      window.location.href = res.url;
    } catch (err) {
      setError((err as Error).message);
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    if (!window.confirm("Disconnect Google Drive? Imported documents stay searchable.")) return;
    setError("");
    setNotice("");
    try {
      await disconnectDrive();
      setConnected(false);
      setDriveFiles([]);
      setDriveFolders([]);
      setFolderStack([]);
      setFilePageToken(null);
      setFolderPageToken(null);
      setSelectedFiles({});
      setSelectedFolderIds([]);
      setFileRoles({});
      setItemDepartments({});
      setImportResults([]);
      setNotice("Google Drive disconnected.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function importSelected() {
    if (!selectedDepartmentId) {
      setError("Please select a target department for the imported files.");
      return;
    }

    const files = selectedEntries.map(([fileId]) => ({
      file_id: fileId,
      is_folder: selectedFolderIds.includes(fileId),
      allowed_role_ids: getSelectedRolesForFile(fileId),
      department_id: itemDepartments[fileId] || selectedDepartmentId || undefined,
    }));

    if (!files.length || importDisabled) return;
    setImporting(true);
    setError("");
    setNotice("");
    const allResults: ImportResult[] = [];
    try {
      const res = await importDriveFiles(files, {
        department_id: selectedDepartmentId || undefined,
        folder_mappings: itemDepartments,
      });
      allResults.push(...(res.results ?? []));
      setImportResults((prev) => [...allResults, ...prev]);
      setSelectedFiles({});
      setSelectedFolderIds([]);
      setFileRoles({});
      setItemDepartments({});
      const ok = allResults.filter((r) => r.status === "success").length;
      const total = allResults.length;
      setNotice(`Imported ${ok} of ${total} file${total === 1 ? "" : "s"}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  }

  if (checking) {
    return <p className="text-sm text-muted">Checking Google Drive connection…</p>;
  }

  return (
    <PageTransition className="page-stack max-w-3xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Integrations</h1>
        <p className="text-sm text-muted">
          Connect Google Drive and import documents directly into your workspace departments with per-file access control.
        </p>
        {!connected && !user?.is_owner && !user?.permissions?.includes("drive:connect") && (
          <p className="mt-2 text-sm text-muted">
            A role with Drive connection permission must connect Google Drive before you can import.
          </p>
        )}
      </div>

      {notice && (
        <p role="status" className="notice notice-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}

      <Card className="p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-content">Google Drive</h2>
            <p className="text-sm text-muted">
              {connected ? "Connected" : "Not connected"}
            </p>
          </div>
          {!connected && (user?.is_owner || user?.permissions?.includes("drive:connect")) ? (
            <Button onClick={connectDrive} disabled={connecting}>
              {connecting ? "Connecting…" : "Connect Google Drive"}
            </Button>
          ) : connected && (
            <button
              type="button"
              onClick={handleDisconnect}
              className="text-sm text-danger hover:underline"
            >
              Disconnect
            </button>
          )}
        </div>

        {connected && (
          <div>
            <p className="notice mb-4 bg-background text-muted">
              EKIP requests read-only access to files in your Google Drive. Imports are limited to
              files and folders you select here, and are organized by department. You can disconnect EKIP or revoke access in your Google Account.
            </p>

            {/* Department Selection Section */}
            <div className="mb-6 rounded-lg border border-line bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="drive-dept-select" className="text-xs font-medium text-content">
                    Default department for imports:
                  </label>
                  {departments.length === 0 ? (
                    <span className="text-xs text-danger">No departments found.</span>
                  ) : (
                    <select
                      id="drive-dept-select"
                      value={selectedDepartmentId}
                      onChange={(e) => setSelectedDepartmentId(e.target.value)}
                      className="form-control"
                    >
                      {departments.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name} {dept.workspace?.name ? `(${dept.workspace.name})` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {canManageDepts && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="text-xs py-1 px-2.5"
                    onClick={() => {
                      setCreateDeptError("");
                      setShowCreateDeptModal(true);
                    }}
                  >
                    + Create department
                  </Button>
                )}
              </div>
            </div>

            <h3 className="mb-3 font-medium text-content">Browse and select Drive items</h3>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => navigateToFolder(-1)}
              >
                My Drive
              </button>
              {folderStack.map((folder, index) => (
                <span key={folder.id} className="flex items-center gap-2">
                  <span className="text-muted">/</span>
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    onClick={() => navigateToFolder(index)}
                  >
                    {folder.name}
                  </button>
                </span>
              ))}
            </div>

            {driveFiles.length + driveFolders.length > 0 ? (
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {[...driveFolders.map((folder) => ({ ...folder, is_folder: true })), ...driveFiles].map((item) => {
                  const checked = Boolean(selectedFiles[item.id]);
                  const itemDept = itemDepartments[item.id] || selectedDepartmentId;
                  const availableItemRoles = getRolesForDepartment(itemDept);
                  const selectedRoles = getSelectedRolesForFile(item.id);

                  return (
                    <div key={item.id} className="rounded-md border border-line p-3 transition-colors duration-150 hover:bg-background">
                      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelection(item)}
                          aria-label={`Select ${item.name}`}
                          className="size-4 shrink-0 accent-accent"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-sm font-medium text-content">
                          {item.is_folder ? "📁 " : ""}{item.name}
                        </span>
                        {item.is_folder && (
                          <button
                            type="button"
                            className="text-xs text-accent hover:underline"
                            onClick={() => openFolder(item)}
                          >
                            Open
                          </button>
                        )}
                        <span className="ml-6 basis-full text-xs text-muted empty:hidden sm:ml-auto sm:basis-auto">
                          {[formatFileSize(item.size), formatModifiedTime(item.modifiedTime)]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>

                      {checked && (
                        <div className="mt-3 space-y-2.5 border-t border-line pt-2.5">
                          {/* Department mapping for this specific folder/file */}
                          {departments.length > 1 && (
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-medium text-content">
                                {item.is_folder ? "Folder Department:" : "Department:"}
                              </span>
                              <select
                                value={itemDept}
                                onChange={(event) => {
                                  const departmentId = event.target.value;
                                  const allowedRoleIds = new Set(
                                    roles
                                      .filter(
                                        (role) =>
                                          role.scope !== "department" ||
                                          role.department_id === departmentId
                                      )
                                      .map((role) => role.id)
                                  );
                                  setItemDepartments((previous) => ({
                                    ...previous,
                                    [item.id]: departmentId,
                                  }));
                                  setFileRoles((previous) => ({
                                    ...previous,
                                    [item.id]: (previous[item.id] ?? [user!.role_id]).filter(
                                      (roleId) => allowedRoleIds.has(roleId!)
                                    ),
                                  }));
                                }}
                                className="form-control"
                              >
                                {departments.map((dept) => (
                                  <option key={dept.id} value={dept.id}>
                                    {dept.name}
                                  </option>
                                ))}
                              </select>
                              {item.is_folder && (
                                <span className="text-xs text-muted">
                                  (files in folder inherit this department)
                                </span>
                              )}
                            </div>
                          )}

                          <RoleSelector
                            filename={item.name}
                            selected={selectedRoles}
                            roles={availableItemRoles}
                            ownRoleId={user!.role_id}
                            canManageAccess={canManageAccess}
                            onChange={(next) =>
                              setFileRoles((prev) => ({ ...prev, [item.id]: next }))
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              !loadingFiles && (
                <p className="text-sm text-muted">
                  No supported files or folders found here. Supported files: PDF, DOCX, XLSX, TXT.
                </p>
              )
            )}

            {folderPageToken && (
              <Button
                variant="secondary"
                className="mt-3 w-full"
                disabled={loadingFiles}
                onClick={() =>
                  loadItems(
                    folderStack.at(-1)?.id ?? null,
                    undefined,
                    folderPageToken
                  )
                }
              >
                {loadingFiles ? "Loading…" : "Load more folders"}
              </Button>
            )}
            {filePageToken && (
              <Button
                variant="secondary"
                className="mt-3 w-full"
                disabled={loadingFiles}
                onClick={() =>
                  loadItems(
                    folderStack.at(-1)?.id ?? null,
                    filePageToken,
                    undefined
                  )
                }
              >
                {loadingFiles ? "Loading…" : "Load more"}
              </Button>
            )}

            <Button
              onClick={importSelected}
              disabled={importDisabled}
              className="mt-4 w-full"
            >
              {importing
                ? "Importing…"
                : `Import selected (${selectedEntries.length})`}
            </Button>
            {ownRoleMissing && selectedEntries.length > 0 && (
              <p role="alert" className="mt-2 text-xs text-danger">
                Each selection must include your own role ({user?.role}).
              </p>
            )}
            {selectedEntries.length > MAX_FILES_PER_IMPORT && (
              <p role="alert" className="mt-2 text-xs text-danger">
                Select no more than {MAX_FILES_PER_IMPORT} files or folders per import.
              </p>
            )}
            {loadingFiles && driveFiles.length + driveFolders.length === 0 && (
              <p className="mt-2 text-sm text-muted">Loading Drive files…</p>
            )}
          </div>
        )}
      </Card>

      {importResults.length > 0 && (
        <Card className="divide-y divide-line">
          <div className="bg-subtle px-4 py-3">
            <h2 className="text-base font-semibold text-content">Import results</h2>
          </div>
          {importResults.map((result, i) => (
            <div
              key={`${result.file_id}-${i}`}
              className={`flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm ${
                result.status === "success" ? "text-success" : "text-danger"
              }`}
            >
              <span aria-hidden="true">{result.status === "success" ? "✓" : "✕"}</span>
              <span className="max-w-full truncate font-mono font-medium">
                {result.filename ?? result.file_id}
              </span>
              <span className="text-xs wrap-anywhere sm:ml-auto">
                {result.status === "success"
                  ? `${result.chunk_count ?? 0} chunks created`
                  : result.error ?? "Import failed"}
              </span>
            </div>
          ))}
        </Card>
      )}

      {/* Create Department Modal */}
      {showCreateDeptModal && (
        <ModalBackdrop>
          <Card className="flex w-full max-w-md flex-col max-h-[calc(100dvh-3rem)] gap-4 overflow-y-auto p-4 sm:p-6">
            <div className="border-b border-line pb-2">
              <h2 className="text-lg text-content">Create new department</h2>
              <p className="text-xs text-muted">
                Add a department to organize imported Google Drive files.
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
                  placeholder="Brief summary of department responsibilities..."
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
