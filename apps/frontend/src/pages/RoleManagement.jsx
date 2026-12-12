import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createOrganizationRole,
  deleteOrganizationRole,
  getOrganizationRoles,
  getDepartments,
  reorderOrganizationRole,
  updateOrganizationRole,
} from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";

const emptyDraft = {
  id: null,
  name: "",
  permissions: [],
  scope: "organization",
  department_id: "",
};

const PERMISSION_DETAILS = {
  "data:query": {
    label: "Query connected data",
    group: "Data sources",
    description: "Ask questions about data covered by the role’s table and row grants",
  },
  "documents:search": {
    label: "Search documents",
    group: "Documents",
    description: "Search and query indexed documents across allowed departments",
  },
  "documents:upload": {
    label: "Upload documents",
    group: "Documents",
    description: "Upload new files to be processed and indexed",
  },
  "documents:delete": {
    label: "Delete documents",
    group: "Documents",
    description: "Permanently delete documents and remove their embeddings",
  },
  "documents:reindex": {
    label: "Reindex documents",
    group: "Documents",
    description: "Re-run text/visual pipeline on existing documents",
  },
  "documents:manage_access": {
    label: "Manage folder and document access",
    group: "Documents",
    description: "Set role grants on documents and folders, including inherited folder permissions",
  },
  "playground:run": {
    label: "Run RAG Playground",
    group: "Testing tools",
    description: "Test an answer as an eligible role and review its sources. Requires Search documents.",
  },
  "permissions:simulate_roles": {
    label: "Simulate role access",
    group: "Testing tools",
    description: "Check which documents an eligible role can retrieve. Requires Search documents.",
  },
  "permissions:simulate_users": {
    label: "Simulate user access",
    group: "Testing tools",
    description: "Check which documents an eligible user can retrieve. Requires Search documents.",
  },
  "drive:connect": {
    label: "Connect Google Drive",
    group: "Integrations",
    description: "Authenticate and connect Google Drive accounts",
  },
  "drive:import": {
    label: "Import from Drive",
    group: "Integrations",
    description: "Import files and folders directly from Google Drive",
  },
  "users:manage": {
    label: "Manage users",
    group: "Administration",
    description: "Create users and manage role assignments and accounts below your rank",
  },
  "roles:manage": {
    label: "Manage roles and hierarchy",
    group: "Administration",
    description: "Create, edit, delete, and reorder roles below your rank",
  },
  "departments:manage": {
    label: "Manage departments",
    group: "Administration",
    description: "Create, rename, and delete workspace departments",
  },
  "workspace:manage": {
    label: "Manage workspace",
    group: "Administration",
    description: "Manage workspace settings and configure data sources",
  },
  "analytics:view": {
    label: "View analytics",
    group: "Analytics",
    description: "View search queries, user trends, and document analytics",
  },
};

function getPermissionMeta(permission) {
  if (PERMISSION_DETAILS[permission]) {
    return PERMISSION_DETAILS[permission];
  }
  return {
    label: permission
      .split(":")
      .map((p) => p.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(" — "),
    group: "Other",
    description: "",
  };
}

export default function RoleManagement() {
  const { user } = useAuth();
  const isOrgOwner = user?.is_owner ?? false;
  const [roles, setRoles] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const roleNameInput = useRef(null);
  const editorBody = useRef(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deletingRole, setDeletingRole] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [draggedRole, setDraggedRole] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [moving, setMoving] = useState(false);

  const manageableDepartments = departments.filter(
    (department) =>
      isOrgOwner ||
      (user?.permissions?.includes("departments:manage") &&
        user?.department_ids?.includes(department.id))
  );
  const editingRole = roles.find((role) => role.id === draft.id);
  const roleScopeLocked = Boolean(
    editingRole && (editingRole.member_count || editingRole.document_count ||
      editingRole.folder_count || editingRole.data_source_grant_count)
  );

  const load = useCallback(async () => {
    try {
      const [result, departmentResult] = await Promise.all([
        getOrganizationRoles(),
        getDepartments(),
      ]);
      setRoles(result.roles || []);
      setPermissions(result.permissions || []);
      setDepartments(departmentResult.departments ?? (Array.isArray(departmentResult) ? departmentResult : []));
      setError("");
    } catch (loadError) {
      setError(loadError.message || "Failed to load roles");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const canGrant = (permission) => isOrgOwner || user?.permissions?.includes(permission);

  function canMove(from, to) {
    return from >= 0 && from < roles.length && to >= 0 && to < roles.length && from !== to &&
      Math.abs(roles[from].position - roles[to].position) === Math.abs(from - to) &&
      roles.slice(Math.min(from, to), Math.max(from, to) + 1).every((role) => role.can_manage);
  }

  async function moveRole(from, to) {
    setDraggedRole(null);
    setDropTarget(null);
    if (moving || !canMove(from, to)) return;
    setMoving(true);
    setError("");
    setNotice("");
    try {
      await reorderOrganizationRole(roles[from].id, roles[to].id);
      await load();
      setNotice(`Role "${roles[from].name}" moved.`);
    } catch (moveError) {
      await load();
      setError(moveError.message);
    } finally {
      setMoving(false);
    }
  }

  function togglePermission(permission) {
    setDraft((current) => ({
      ...current,
      permissions: current.permissions.includes(permission)
        ? current.permissions.filter((item) => item !== permission)
        : [...current.permissions, permission],
    }));
  }

  function toggleAllInGroup(groupPermissions, shouldSelect) {
    setDraft((current) => {
      const remaining = current.permissions.filter((p) => !groupPermissions.includes(p));
      return {
        ...current,
        permissions: shouldSelect ? [...remaining, ...groupPermissions] : remaining,
      };
    });
  }

  function startCreatingRole() {
    if (draft.id) setDraft(emptyDraft);
    roleNameInput.current?.focus();
  }

  function startEditingRole(role) {
    setDraft({
      id: role.id,
      name: role.name,
      permissions: role.permissions,
      scope: role.scope || "organization",
      department_id: role.department_id || "",
    });
    roleNameInput.current?.focus();
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (draft.id) {
        await updateOrganizationRole(draft.id, {
          name: draft.name,
          permissions: draft.permissions,
          scope: draft.scope,
          department_id: draft.scope === "department" ? draft.department_id : null,
        });
        setNotice(`Role "${draft.name}" updated successfully.`);
      } else {
        await createOrganizationRole({
          name: draft.name,
          permissions: draft.permissions,
          scope: draft.scope,
          department_id: draft.scope === "department" ? draft.department_id : null,
        });
        setNotice(`Role "${draft.name}" created successfully.`);
      }
      setDraft(emptyDraft);
      if (editorBody.current) editorBody.current.scrollTop = 0;
      await load();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  function requestDelete(role) {
    if (!role.can_manage) return;
    setDeleteConfirm(role);
  }

  async function confirmDelete() {
    if (!deleteConfirm) return;
    setDeletingRole(deleteConfirm.id);
    setError("");
    setNotice("");
    try {
      await deleteOrganizationRole(deleteConfirm.id);
      setNotice(`Role "${deleteConfirm.name}" deleted.`);
      setDeleteConfirm(null);
      if (deleteConfirm.id === draft.id) setDraft(emptyDraft);
      await load();
    } catch (deleteError) {
      setError(deleteError.message);
    } finally {
      setDeletingRole(null);
    }
  }

  function cancelDelete() {
    setDeleteConfirm(null);
  }

  const groupedPermissions = permissions.reduce((acc, permission) => {
    const meta = getPermissionMeta(permission);
    if (!acc[meta.group]) acc[meta.group] = [];
    acc[meta.group].push({ permission, ...meta });
    return acc;
  }, {});

  return (
    <PageTransition className="flex min-h-0 min-w-0 flex-col gap-3 lg:h-full">
      {/* Header */}
      <h1 className="shrink-0 text-2xl font-semibold tracking-tight text-content">
        Organization roles & permissions
      </h1>

      {/* Global Alerts */}
      {error && (
        <div
          role="alert"
          className="notice notice-error shrink-0"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="notice notice-success shrink-0"
        >
          {notice}
        </div>
      )}

      <div className="grid min-h-0 gap-3 lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-[minmax(0,1fr)]">
        {/* Roles List Card */}
        <Card className="flex min-h-0 flex-col lg:max-h-full lg:self-start">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div>
              <h2 id="role-hierarchy-heading" className="text-base text-content">Role hierarchy</h2>
              <p className="text-xs text-muted">Drag or use the arrows to reorder.</p>
            </div>
            <Button type="button" variant="secondary" className="min-h-8 px-3 py-1 text-xs"
              disabled={loading || saving} onClick={startCreatingRole}>
              Add role
            </Button>
          </div>
          <div
            role="region"
            aria-labelledby="role-hierarchy-heading"
            tabIndex={0}
            className="max-h-[55dvh] min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-b-lg focus-visible:outline-offset-[-2px] lg:max-h-none"
          >
            {loading ? (
              <p className="p-3 text-sm text-muted">Loading roles…</p>
            ) : roles.length === 0 ? (
              <p className="p-3 text-sm text-muted">No roles defined yet.</p>
            ) : (
              <ol className="divide-y divide-line">
                {roles.map((role, index) => (
                  <li
                    key={role.id}
                    className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 px-3 py-3 transition-colors duration-150 ${
                      dropTarget === role.id
                        ? "bg-accent/10 ring-1 ring-inset ring-accent"
                        : draft.id === role.id ? "bg-accent-subtle" : "hover:bg-background"
                    }`}
                    onDragOver={(event) => {
                      if (moving || !canMove(roles.findIndex(({ id }) => id === draggedRole), index)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDropTarget(role.id);
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      moveRole(roles.findIndex(({ id }) => id === draggedRole), index);
                    }}
                  >
                    <div className="flex shrink-0 flex-col items-center text-muted">
                      {role.can_manage ? (
                        <>
                          <span
                            draggable={!moving}
                            title={`Drag to move ${role.name}`}
                            className="cursor-grab select-none px-2 text-xl active:cursor-grabbing"
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", role.id);
                              setDraggedRole(role.id);
                            }}
                            onDragEnd={() => {
                              setDraggedRole(null);
                              setDropTarget(null);
                            }}
                          >⠿</span>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              className="rounded px-1 enabled:hover:bg-subtle disabled:opacity-30"
                              aria-label={`Move ${role.name} up`}
                              disabled={moving || !canMove(index, index - 1)}
                              onClick={() => moveRole(index, index - 1)}
                            >↑</button>
                            <button
                              type="button"
                              className="rounded px-1 enabled:hover:bg-subtle disabled:opacity-30"
                              aria-label={`Move ${role.name} down`}
                              disabled={moving || !canMove(index, index + 1)}
                              onClick={() => moveRole(index, index + 1)}
                            >↓</button>
                          </div>
                        </>
                      ) : (
                        <span title={role.management_error} role="img" aria-label="Locked" className="mt-1 px-2">
                          <span aria-hidden="true" className="relative mt-2 block h-2.5 w-3 rounded-sm border border-current before:absolute before:bottom-full before:left-0.5 before:h-1.5 before:w-1.5 before:rounded-t-full before:border before:border-b-0 before:border-current before:content-['']" />
                        </span>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1.5">
                      <div className="min-w-0 flex-[1_1_10rem]">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-medium wrap-anywhere text-content">{role.name}</h3>
                          {role.is_owner && (
                            <span className="rounded bg-role-admin/10 px-2 py-0.5 text-xs font-medium text-role-admin">
                              Protected Owner
                            </span>
                          )}
                          {role.scope_review_required && (
                            <span className="rounded-md border border-line bg-danger-subtle px-2 py-1 text-xs font-medium text-danger">
                              Owner review required
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-xs wrap-anywhere text-muted">
                          {role.scope === "department"
                            ? `Department-specific · ${role.department?.name || "Department"} · `
                            : "Organization-wide · "}
                          {role.member_count} member{role.member_count === 1 ? "" : "s"}
                        </p>

                        {/* Permissions Badges */}
                        {role.permissions.length ? (
                          <details className="mt-1 text-xs text-muted">
                            <summary className="w-fit rounded-sm hover:text-content">
                              {role.permissions.length} permission{role.permissions.length === 1 ? "" : "s"}
                            </summary>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {role.permissions.map((perm) => {
                                const meta = getPermissionMeta(perm);
                                return (
                                  <span
                                    key={perm}
                                    className="rounded-md border border-line bg-subtle px-2 py-1 text-xs font-medium text-muted"
                                    title={meta.description || meta.label}
                                  >
                                    {meta.label}
                                  </span>
                                );
                              })}
                            </div>
                          </details>
                        ) : (
                          <p className="mt-1 text-xs text-muted">No permissions granted</p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5" title={role.management_error ?? undefined}>
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-8 px-2.5 py-1 text-xs"
                          disabled={!role.can_manage || moving || saving}
                          onClick={() => startEditingRole(role)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-8 px-2.5 py-1 text-xs enabled:hover:text-danger"
                          onClick={() => requestDelete(role)}
                          disabled={!role.can_manage || moving}
                        >
                          {deletingRole === role.id ? "Deleting…" : "Delete"}
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Card>

        {/* Create / Edit Role Card */}
        <Card className="@container flex min-h-0 flex-col">
          <h2 id="role-editor-heading" className="shrink-0 border-b border-line px-3 py-2.5 text-base wrap-anywhere text-content">
            {draft.id ? `Edit role: ${editingRole?.name ?? draft.name}` : "Create role"}
          </h2>
          <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
            <div
              ref={editorBody}
              role="region"
              aria-labelledby="role-editor-heading"
              tabIndex={0}
              className="min-h-0 flex-1 focus-visible:outline-offset-[-2px] lg:overflow-y-auto lg:overscroll-contain"
            >
              <fieldset disabled={loading || saving} className="flex min-w-0 flex-col gap-3 p-3">
                {editingRole?.scope_review_required && (
                  <div className="notice notice-error">
                    This legacy role is quarantined until the organization Owner explicitly confirms its scope.
                    Reassign all users and access grants before resolving it.
                  </div>
                )}

                <div className="grid gap-3 @md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-sm text-content">
                    Role name
                    <input
                      ref={roleNameInput}
                      required
                      maxLength={48}
                      value={draft.name}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      placeholder="e.g. Research Associate"
                      className="form-control"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-content">
                    Role scope
                    <select
                      className="form-control"
                      value={draft.scope}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          scope: event.target.value,
                          department_id: event.target.value === "organization" ? "" : draft.department_id,
                        })
                      }
                      disabled={roleScopeLocked}
                    >
                      <option
                        value="organization"
                        disabled={!isOrgOwner && user?.role_scope === "department"}
                      >
                        Organization-wide
                      </option>
                      <option
                        value="department"
                        disabled={!isOrgOwner && !user?.permissions?.includes("departments:manage")}
                      >
                        Department-specific
                      </option>
                    </select>
                  </label>
                  {draft.scope === "department" && (
                    <label className="flex flex-col gap-1 text-sm text-content @md:col-span-2">
                      Department
                      <select
                        required
                        className="form-control"
                        value={draft.department_id}
                        onChange={(event) => setDraft({ ...draft, department_id: event.target.value })}
                        disabled={roleScopeLocked}
                      >
                        <option value="">Select a department</option>
                        {editingRole?.department_id && draft.department_id === editingRole.department_id &&
                          !manageableDepartments.some(({ id }) => id === editingRole.department_id) && (
                            <option value={editingRole.department_id}>{editingRole.department?.name}</option>
                          )}
                        {manageableDepartments.map((department) => (
                          <option key={department.id} value={department.id}>{department.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* Grouped Permissions */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-sm font-medium text-content">Role permissions</span>
                    <span className="text-xs text-muted">
                      {draft.permissions.length} of {permissions.length} permissions enabled
                    </span>
                  </div>

                  <div className="grid items-start gap-2.5 @xl:grid-cols-2">
                    {Object.entries(groupedPermissions).map(([groupName, items]) => {
                      const grantable = items.map(({ permission }) => permission).filter(canGrant);
                      const allSelected = grantable.every((permission) => draft.permissions.includes(permission));

                      return (
                        <div
                          key={groupName}
                          className="rounded-md border border-line p-2.5"
                        >
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 border-b border-line pb-1.5">
                            <span className="text-xs font-semibold uppercase tracking-wider text-content">
                              {groupName}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleAllInGroup(grantable, !allSelected)}
                              disabled={!grantable.length}
                              className="text-xs font-medium text-accent enabled:hover:underline disabled:opacity-50"
                            >
                              {allSelected ? "Deselect all" : "Select all"}
                            </button>
                          </div>

                          <div className="flex flex-col gap-1">
                            {items.map(({ permission, label, description }) => {
                              const isChecked = draft.permissions.includes(permission);
                              const disabled = !canGrant(permission);
                              return (
                                <label
                                  key={permission}
                                  title={disabled ? "You need this permission to grant it." : undefined}
                                  className={`flex items-start gap-2.5 rounded-md p-1.5 transition-colors duration-150 ${
                                    disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-background"
                                  } ${
                                    isChecked ? "bg-subtle" : ""
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={disabled}
                                    onChange={() => togglePermission(permission)}
                                    className="mt-0.5 size-4 shrink-0 accent-accent"
                                  />
                                  <div className="flex flex-col">
                                    <span className="text-xs font-medium text-content">
                                      {label}
                                    </span>
                                    {description && (
                                      <span className="text-xs leading-tight text-muted">
                                        {description}
                                      </span>
                                    )}
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </fieldset>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-3 py-2">
              <Button type="submit" disabled={loading || saving || !draft.name.trim() || (draft.id && !editingRole?.can_manage)}>
                {saving ? "Saving…" : draft.id ? "Save role changes" : "Create role"}
              </Button>
              {draft.id && (
                <Button type="button" variant="secondary" disabled={saving} onClick={startCreatingRole}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <ModalBackdrop>
          <Card className="flex w-full max-w-sm flex-col max-h-[calc(100dvh-3rem)] gap-4 overflow-y-auto p-4 sm:p-6">
            <h2 className="text-lg text-content">Delete role?</h2>
            <p className="text-sm text-content">
              Are you sure you want to delete the role{" "}
              <strong>{deleteConfirm.name}</strong>?
            </p>
            {deleteConfirm.member_count > 0 && (
              <div className="rounded-md border border-line bg-surface p-3 text-xs text-danger">
                This role is assigned to {deleteConfirm.member_count} user
                {deleteConfirm.member_count === 1 ? "" : "s"}. Reassign them before deleting it.
              </div>
            )}
            {deleteConfirm.document_count > 0 && (
              <div className="rounded-md border border-line bg-surface p-3 text-xs text-danger">
                This role grants access to {deleteConfirm.document_count} document
                {deleteConfirm.document_count === 1 ? "" : "s"}. Reassign the document permissions before deleting it.
              </div>
            )}
            {(deleteConfirm.folder_count > 0 || deleteConfirm.data_source_grant_count > 0) && (
              <div className="rounded-md border border-line bg-surface p-3 text-xs text-danger">
                Clear this role’s folder and data source grants before deleting it.
              </div>
            )}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={cancelDelete}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={confirmDelete}
                disabled={
                  deletingRole === deleteConfirm.id ||
                  deleteConfirm.member_count > 0 ||
                  deleteConfirm.document_count > 0 ||
                  deleteConfirm.folder_count > 0 ||
                  deleteConfirm.data_source_grant_count > 0
                }
              >
                {deletingRole === deleteConfirm.id
                  ? "Deleting…"
                  : deleteConfirm.member_count > 0 || deleteConfirm.document_count > 0 ||
                      deleteConfirm.folder_count > 0 || deleteConfirm.data_source_grant_count > 0
                  ? "Reassign first"
                  : "Delete role"}
              </Button>
            </div>
          </Card>
        </ModalBackdrop>
      )}
    </PageTransition>
  );
}
