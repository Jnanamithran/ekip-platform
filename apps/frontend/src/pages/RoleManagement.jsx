import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Lock } from "lucide-react";
import { Link } from "react-router-dom";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useAuth } from "../lib/AuthContext";
import {
  createOrganizationRole,
  deleteOrganizationRole,
  getOrganizationRoles,
  getDepartments,
  reorderOrganizationRole,
  updateOrganizationRole,
} from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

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
  "data_sources:manage": {
    label: "Manage data sources",
    group: "Data sources",
    description: "Connect PostgreSQL sources, refresh schemas, and configure table and row access policies",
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
  "documents:view_pii": {
    label: "View personal data",
    group: "Documents",
    description: "Read unmasked document answers, excerpts and original previews",
  },
  "documents:manage_access": {
    label: "Manage folder and document access",
    group: "Documents",
    description: "Set role grants on documents and folders, including inherited folder permissions",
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
  "evaluations:manage": {
    label: "Review evaluation candidates",
    group: "Testing tools",
    description: "Approve, reject, and export user-flagged evaluation feedback cases",
  },
  "drive:connect": {
    label: "Connect Google Drive",
    group: "Google Drive",
    description: "Authenticate and connect Google Drive accounts",
  },
  "drive:import": {
    label: "Import from Drive",
    group: "Google Drive",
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
  "prompts:manage_team": {
    label: "Manage team prompts",
    group: "Administration",
    description: "Create, edit, and delete shared team slash prompts in Prompt Library",
  },
  "workspace:manage": {
    label: "Manage workspace",
    group: "Administration",
    description: "Manage workspace settings and general workspace configuration",
  },
  "analytics:view": {
    label: "View analytics",
    group: "Analytics",
    description: "View search queries, user trends, and document analytics",
  },
  "knowledge_gaps:view": {
    label: "View knowledge gaps",
    group: "Analytics",
    description: "Review unanswered question clusters and recurring retrieval gaps",
  },
};

function getPermissionMeta(permission) {
  if (PERMISSION_DETAILS[permission]) return PERMISSION_DETAILS[permission];
  return {
    label: permission
      .split(":")
      .map((p) => p.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(" — "),
    group: "Other",
    description: "",
  };
}

export default function RoleManagement({ embedded = false }) {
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
    editingRole &&
      (editingRole.member_count ||
        editingRole.document_count ||
        editingRole.folder_count ||
        editingRole.data_source_grant_count)
  );

  const load = useCallback(async () => {
    try {
      const [result, departmentResult] = await Promise.all([
        getOrganizationRoles(),
        getDepartments(),
      ]);
      setRoles(result.roles || []);
      setPermissions(result.permissions || []);
      setDepartments(
        departmentResult.departments ??
          (Array.isArray(departmentResult) ? departmentResult : [])
      );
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
    return (
      from >= 0 &&
      from < roles.length &&
      to >= 0 &&
      to < roles.length &&
      from !== to &&
      Math.abs(roles[from].position - roles[to].position) === Math.abs(from - to) &&
      roles.slice(Math.min(from, to), Math.max(from, to) + 1).every((role) => role.can_manage)
    );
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

  const groupedPermissions = permissions.reduce((acc, permission) => {
    const meta = getPermissionMeta(permission);
    if (!acc[meta.group]) acc[meta.group] = [];
    acc[meta.group].push({ permission, ...meta });
    return acc;
  }, {});

  const content = (
    <div className="flex min-h-0 min-w-0 flex-col gap-4">
      {!embedded && (
        <h1 className="shrink-0 text-2xl font-semibold tracking-tight text-content">
          Organization roles &amp; permissions
        </h1>
      )}

      {error && (
        <StatusBanner tone="error" message={error} onRetry={load} onDismiss={() => setError("")} />
      )}
      {notice && (
        <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />
      )}

      <div className="grid min-h-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Roles Hierarchy */}
        <Card className="flex min-h-0 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-rail px-4 py-3">
            <div>
              <h2 id="role-hierarchy-heading" className="text-sm font-semibold text-content">
                Role hierarchy
              </h2>
              <p className="text-xs text-muted">Drag or use arrows to reorder rank.</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={loading || saving}
              onClick={startCreatingRole}
            >
              Add role
            </Button>
          </div>

          <div
            role="region"
            aria-labelledby="role-hierarchy-heading"
            tabIndex={0}
            className="max-h-[65dvh] min-h-0 overflow-y-auto"
          >
            {loading ? (
              <p className="p-4 text-sm text-muted">Loading roles…</p>
            ) : roles.length === 0 ? (
              <p className="p-4 text-sm text-muted">No roles defined yet.</p>
            ) : (
              <ol className="divide-y divide-line">
                {roles.map((role, index) => (
                  <li
                    key={role.id}
                    className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 px-3 py-3 transition-colors duration-150 ${
                      dropTarget === role.id
                        ? "bg-accent-subtle ring-1 ring-inset ring-accent"
                        : draft.id === role.id
                          ? "bg-subtle"
                          : "hover:bg-subtle/50"
                    }`}
                    onDragOver={(event) => {
                      if (
                        moving ||
                        !canMove(roles.findIndex(({ id }) => id === draggedRole), index)
                      ) {
                        return;
                      }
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
                    <div className="flex shrink-0 flex-col items-center gap-1 text-muted">
                      {role.can_manage ? (
                        <>
                          <span
                            draggable={!moving}
                            title={`Drag to move ${role.name}`}
                            className="cursor-grab rounded p-0.5 hover:bg-subtle hover:text-content active:cursor-grabbing"
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", role.id);
                              setDraggedRole(role.id);
                            }}
                            onDragEnd={() => {
                              setDraggedRole(null);
                              setDropTarget(null);
                            }}
                          >
                            <GripVertical className="size-4" strokeWidth={1.75} aria-hidden="true" />
                          </span>
                          <div className="flex gap-0.5">
                            <button
                              type="button"
                              className="rounded p-0.5 enabled:hover:bg-subtle enabled:hover:text-content disabled:opacity-30"
                              aria-label={`Move ${role.name} up`}
                              disabled={moving || !canMove(index, index - 1)}
                              onClick={() => moveRole(index, index - 1)}
                            >
                              <ArrowUp className="size-3" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              className="rounded p-0.5 enabled:hover:bg-subtle enabled:hover:text-content disabled:opacity-30"
                              aria-label={`Move ${role.name} down`}
                              disabled={moving || !canMove(index, index + 1)}
                              onClick={() => moveRole(index, index + 1)}
                            >
                              <ArrowDown className="size-3" strokeWidth={1.75} />
                            </button>
                          </div>
                        </>
                      ) : (
                        <span
                          title={role.management_error}
                          role="img"
                          aria-label="Locked"
                          className="p-1.5 text-muted"
                        >
                          <Lock className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-medium wrap-anywhere text-content">
                            {role.name}
                          </h3>
                          {role.is_owner && <Badge tone="accent">Protected Owner</Badge>}
                          {role.scope_review_required && (
                            <Badge tone="danger">Owner review required</Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs wrap-anywhere text-muted">
                          {role.scope === "department"
                            ? `Department · ${role.department?.name || "Department"} · `
                            : "Organization-wide · "}
                          {role.member_count} member{role.member_count === 1 ? "" : "s"}
                        </p>
                        {role.permissions.length ? (
                          <details className="mt-1.5 text-xs text-muted">
                            <summary className="w-fit cursor-pointer hover:text-content">
                              {role.permissions.length} permission
                              {role.permissions.length === 1 ? "" : "s"}
                            </summary>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {role.permissions.map((perm) => {
                                const meta = getPermissionMeta(perm);
                                return (
                                  <Badge key={perm} tone="neutral" title={meta.description || meta.label}>
                                    {meta.label}
                                  </Badge>
                                );
                              })}
                            </div>
                          </details>
                        ) : (
                          <p className="mt-1 text-xs text-muted">No permissions granted</p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5" title={role.management_error ?? undefined}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!role.can_manage || moving || saving}
                          onClick={() => startEditingRole(role)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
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
        <Card className="flex min-h-0 flex-col overflow-hidden">
          <div className="border-b border-line bg-rail px-4 py-3">
            <h2 id="role-editor-heading" className="text-sm font-semibold wrap-anywhere text-content">
              {draft.id ? `Edit role: ${editingRole?.name ?? draft.name}` : "Create role"}
            </h2>
          </div>

          <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
            <div
              ref={editorBody}
              role="region"
              aria-labelledby="role-editor-heading"
              tabIndex={0}
              className="max-h-[60dvh] overflow-y-auto p-4"
            >
              <fieldset disabled={loading || saving} className="flex min-w-0 flex-col gap-4">
                {editingRole?.scope_review_required && (
                  <StatusBanner
                    tone="error"
                    message="This legacy role is quarantined until the organization Owner explicitly confirms its scope."
                  />
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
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
                  <Select
                    label="Role scope"
                    value={draft.scope}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        scope: event.target.value,
                        department_id:
                          event.target.value === "organization" ? "" : draft.department_id,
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
                  </Select>
                  {draft.scope === "department" && (
                    <Select
                      required
                      label="Department"
                      wrapperClassName="sm:col-span-2"
                      value={draft.department_id}
                      onChange={(event) => setDraft({ ...draft, department_id: event.target.value })}
                      disabled={roleScopeLocked}
                    >
                      <option value="">Select a department</option>
                      {editingRole?.department_id &&
                        draft.department_id === editingRole.department_id &&
                        !manageableDepartments.some(({ id }) => id === editingRole.department_id) && (
                          <option value={editingRole.department_id}>
                            {editingRole.department?.name}
                          </option>
                        )}
                      {manageableDepartments.map((department) => (
                        <option key={department.id} value={department.id}>
                          {department.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-content">Permissions</span>
                    <span className="font-mono text-[11px] text-muted">
                      {draft.permissions.length} / {permissions.length} enabled
                    </span>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {Object.entries(groupedPermissions).map(([groupName, items]) => {
                      const grantable = items.map(({ permission }) => permission).filter(canGrant);
                      const allSelected =
                        grantable.length > 0 &&
                        grantable.every((permission) => draft.permissions.includes(permission));

                      return (
                        <div key={groupName} className="rounded-lg border border-line bg-rail p-3">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-1 border-b border-line pb-1.5">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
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
                          {groupName === "Google Drive" && (
                            <p className="mb-2 text-xs text-muted">
                              Other source providers are managed by workspace admins in the{" "}
                              {(isOrgOwner || user?.permissions?.includes("workspace:manage")) ? (
                                <Link className="text-accent hover:underline" to="/app/source-connectors">
                                  Source Connectors catalog
                                </Link>
                              ) : "Source Connectors catalog"}
                              ; their imported copies use the EKIP roles selected during setup.
                            </p>
                          )}

                          <div className="flex flex-col gap-2">
                            {items.map(({ permission, label, description }) => {
                              const isChecked = draft.permissions.includes(permission);
                              const disabled = !canGrant(permission);
                              return (
                                <Checkbox
                                  key={permission}
                                  checked={isChecked}
                                  disabled={disabled}
                                  onChange={() => togglePermission(permission)}
                                  label={label}
                                  description={description}
                                  className="rounded-md p-1 hover:bg-surface"
                                />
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

            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-rail px-4 py-3">
              <Button
                type="submit"
                size="sm"
                disabled={
                  loading ||
                  saving ||
                  !draft.name.trim() ||
                  (draft.id && !editingRole?.can_manage)
                }
              >
                {saving ? "Saving…" : draft.id ? "Save role changes" : "Create role"}
              </Button>
              {draft.id && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={saving}
                  onClick={startCreatingRole}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>

      {deleteConfirm && (
        <ModalBackdrop>
          <Card className="flex max-h-[calc(100dvh-3rem)] w-full max-w-sm flex-col gap-4 overflow-y-auto p-5">
            <h2 className="text-base font-semibold text-content">Delete role?</h2>
            <p className="text-sm text-secondary">
              Are you sure you want to delete <strong className="text-content">{deleteConfirm.name}</strong>?
            </p>
            {deleteConfirm.member_count > 0 && (
              <StatusBanner
                tone="error"
                message={`Assigned to ${deleteConfirm.member_count} user${deleteConfirm.member_count === 1 ? "" : "s"}. Reassign them first.`}
              />
            )}
            {deleteConfirm.document_count > 0 && (
              <StatusBanner
                tone="error"
                message={`Grants access to ${deleteConfirm.document_count} document${deleteConfirm.document_count === 1 ? "" : "s"}. Reassign permissions first.`}
              />
            )}
            {(deleteConfirm.folder_count > 0 || deleteConfirm.data_source_grant_count > 0) && (
              <StatusBanner
                tone="error"
                message="Clear this role’s folder and data source grants before deleting it."
              />
            )}
            {error && <StatusBanner tone="error" message={error} />}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" size="sm" onClick={() => setDeleteConfirm(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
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
                  : deleteConfirm.member_count > 0 ||
                      deleteConfirm.document_count > 0 ||
                      deleteConfirm.folder_count > 0 ||
                      deleteConfirm.data_source_grant_count > 0
                    ? "Reassign first"
                    : "Delete role"}
              </Button>
            </div>
          </Card>
        </ModalBackdrop>
      )}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
