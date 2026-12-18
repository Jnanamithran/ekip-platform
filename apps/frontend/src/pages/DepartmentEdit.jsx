import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { apiFetch } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import Badge from "../components/ui/Badge";

export default function DepartmentEdit({ embedded = false }) {
  const [searchParams, setSearchParams] = useSearchParams();

  const [departments, setDepartments] = useState([]);
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("list");

  const [createName, setCreateName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createWorkspaceId, setCreateWorkspaceId] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const [editId, setEditId] = useState("");
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editWorkspaceName, setEditWorkspaceName] = useState("");
  const [editCounts, setEditCounts] = useState({ users: 0, documents: 0 });
  const [updating, setUpdating] = useState(false);
  const [editError, setEditError] = useState("");

  const [deletingDept, setDeletingDept] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [deptRes, wsRes] = await Promise.all([
        apiFetch("/admin/departments"),
        apiFetch("/admin/workspaces").catch(() => ({ workspaces: [] })),
      ]);
      setDepartments(deptRes.departments || []);
      setWorkspaces(wsRes.workspaces || []);
      if (wsRes.workspaces?.length && !createWorkspaceId) {
        setCreateWorkspaceId(wsRes.workspaces[0].id);
      }
    } catch (err) {
      setError(err.message || "Failed to load departments");
    } finally {
      setLoading(false);
    }
  }, [createWorkspaceId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const departmentId = searchParams.get("department");
    if (departmentId && departments.length) {
      const target = departments.find((d) => d.id === departmentId);
      if (target) {
        setEditId(target.id);
        setEditName(target.name);
        setEditDescription(target.description || "");
        setEditWorkspaceName(target.workspace?.name || "");
        setEditCounts({
          users: target._count?.users ?? 0,
          documents: target._count?.documents ?? 0,
        });
        setActiveTab("edit");
      }
    }
  }, [searchParams, departments]);

  function startEdit(dept) {
    setEditId(dept.id);
    setEditName(dept.name);
    setEditDescription(dept.description || "");
    setEditWorkspaceName(dept.workspace?.name || "");
    setEditCounts({
      users: dept._count?.users ?? 0,
      documents: dept._count?.documents ?? 0,
    });
    setEditError("");
    setActiveTab("edit");
  }

  function cancelEdit() {
    setEditId("");
    setEditName("");
    setEditDescription("");
    setEditError("");
    setActiveTab("list");
    if (searchParams.has("department")) {
      const next = new URLSearchParams(searchParams);
      next.delete("department");
      setSearchParams(next, { replace: true });
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!createName.trim()) {
      setCreateError("Department name is required");
      return;
    }

    setCreating(true);
    setCreateError("");
    setError("");
    setSuccess("");

    try {
      await apiFetch("/admin/departments", {
        method: "POST",
        body: JSON.stringify({
          name: createName.trim(),
          description: createDescription.trim() || undefined,
          workspace_id: createWorkspaceId || undefined,
        }),
      });

      setSuccess(`Department "${createName.trim()}" created successfully.`);
      setCreateName("");
      setCreateDescription("");
      setActiveTab("list");
      await loadData();
    } catch (err) {
      setCreateError(err.message || "Could not create department");
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdate(e) {
    e.preventDefault();
    if (!editName.trim()) {
      setEditError("Department name is required");
      return;
    }

    setUpdating(true);
    setEditError("");
    setError("");
    setSuccess("");

    try {
      await apiFetch(`/admin/departments/${encodeURIComponent(editId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          description: editDescription.trim() || null,
        }),
      });

      setSuccess("Department updated successfully.");
      cancelEdit();
      await loadData();
    } catch (err) {
      setEditError(err.message || "Could not update department");
    } finally {
      setUpdating(false);
    }
  }

  async function handleDelete() {
    if (!deletingDept) return;
    setDeleting(true);
    setDeleteError("");
    setError("");
    setSuccess("");

    try {
      await apiFetch(`/admin/departments/${encodeURIComponent(deletingDept.id)}`, {
        method: "DELETE",
      });

      setSuccess(`Department "${deletingDept.name}" deleted successfully.`);
      setDeletingDept(null);
      if (editId === deletingDept.id) cancelEdit();
      await loadData();
    } catch (err) {
      setDeleteError(err.message || "Could not delete department");
    } finally {
      setDeleting(false);
    }
  }

  const filteredDepartments = departments.filter((dept) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      dept.name?.toLowerCase().includes(q) ||
      dept.description?.toLowerCase().includes(q) ||
      dept.workspace?.name?.toLowerCase().includes(q)
    );
  });

  const content = (
    <div className="page-stack max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {!embedded ? (
          <div className="page-heading">
            <h1 className="text-2xl font-semibold tracking-tight text-content">
              Department management
            </h1>
            <p className="text-sm text-secondary">
              Create, edit, and organize departments across your workspaces.
            </p>
          </div>
        ) : (
          <p className="text-sm text-secondary">
            Create, edit, and organize departments across your workspaces.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={activeTab === "list" ? "primary" : "secondary"}
            onClick={() => {
              if (activeTab === "edit") cancelEdit();
              else setActiveTab("list");
            }}
          >
            All departments ({departments.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "create" ? "primary" : "secondary"}
            onClick={() => {
              setCreateError("");
              setActiveTab("create");
            }}
          >
            <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            Add department
          </Button>
        </div>
      </div>

      {success && <StatusBanner tone="success" message={success} onDismiss={() => setSuccess("")} />}
      {error && <StatusBanner tone="error" message={error} onRetry={loadData} onDismiss={() => setError("")} />}

      {activeTab === "create" && (
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-content">Create new department</h2>
            <p className="text-xs text-muted">
              Departments group members and documents within a workspace.
            </p>
          </div>
          <form onSubmit={handleCreate} className="flex max-w-lg flex-col gap-3.5">
            {workspaces.length > 1 && (
              <Select
                id="create-workspace"
                label="Workspace"
                value={createWorkspaceId}
                onChange={(e) => setCreateWorkspaceId(e.target.value)}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </Select>
            )}

            <Input
              id="create-dept-name"
              label="Department name"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="e.g. Engineering, Sales, Legal"
              maxLength={80}
              required
              autoFocus
            />

            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              Description (optional)
              <textarea
                id="create-dept-desc"
                rows={2}
                maxLength={240}
                value={createDescription}
                onChange={(e) => setCreateDescription(e.target.value)}
                placeholder="Brief summary of department responsibilities..."
                className="form-control resize-none"
              />
            </label>

            {createError && <StatusBanner tone="error" message={createError} />}

            <div className="flex items-center gap-2 pt-1">
              <Button type="submit" size="sm" disabled={creating || !createName.trim()}>
                {creating ? "Creating…" : "Create department"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCreateName("");
                  setCreateDescription("");
                  setCreateError("");
                  setActiveTab("list");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      {activeTab === "edit" && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-sm font-semibold text-content">Edit department</h2>
              <p className="text-xs text-muted">
                Workspace: <span className="font-medium text-content">{editWorkspaceName || "Default"}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge>
                {editCounts.users} member{editCounts.users === 1 ? "" : "s"}
              </Badge>
              <Badge>
                {editCounts.documents} doc{editCounts.documents === 1 ? "" : "s"}
              </Badge>
            </div>
          </div>

          <form onSubmit={handleUpdate} className="flex max-w-lg flex-col gap-3.5">
            <Input
              id="edit-dept-name"
              label="Department name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="e.g. Engineering"
              maxLength={80}
              required
              autoFocus
            />

            <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              Description (optional)
              <textarea
                id="edit-dept-desc"
                rows={2}
                maxLength={240}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                placeholder="Brief summary of department responsibilities..."
                className="form-control resize-none"
              />
            </label>

            {editError && <StatusBanner tone="error" message={editError} />}

            <div className="flex items-center gap-2 pt-1">
              <Button type="submit" size="sm" disabled={updating || !editName.trim()}>
                {updating ? "Saving…" : "Save changes"}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={cancelEdit}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-rail px-5 py-3">
          <h2 className="text-sm font-semibold text-content">All departments</h2>
          <div className="w-full sm:w-64">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search departments…"
              className="form-control w-full"
            />
          </div>
        </div>

        {loading ? (
          <p className="p-6 text-center text-sm text-muted">Loading departments…</p>
        ) : filteredDepartments.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-muted">
              {departments.length === 0
                ? "No departments found. Create your first department above."
                : "No departments match your search filter."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filteredDepartments.map((dept) => {
              const memberCount = dept._count?.users ?? 0;
              const docCount = dept._count?.documents ?? 0;
              const additionalAccessCount = dept._count?.authorized_users ?? 0;
              const hasRecords = memberCount > 0 || docCount > 0 || additionalAccessCount > 0;

              return (
                <div
                  key={dept.id}
                  className="flex flex-wrap items-center justify-between gap-4 p-4 transition-colors hover:bg-subtle/40"
                >
                  <div className="flex min-w-0 flex-col gap-1.5 wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-content">{dept.name}</span>
                      {dept.is_default && <Badge>Default</Badge>}
                      {dept.workspace?.name && <Badge>{dept.workspace.name}</Badge>}
                    </div>
                    {dept.description && (
                      <p className="max-w-md text-xs text-secondary">{dept.description}</p>
                    )}
                    <p className="font-mono text-[11px] text-muted">
                      {memberCount} member{memberCount === 1 ? "" : "s"} · {docCount} document
                      {docCount === 1 ? "" : "s"} · {additionalAccessCount} additional access grant
                      {additionalAccessCount === 1 ? "" : "s"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => startEdit(dept)}
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={hasRecords || dept.is_default}
                      onClick={() => {
                        setDeleteError("");
                        setDeletingDept(dept);
                      }}
                      title={
                        dept.is_default
                          ? "The default department cannot be deleted"
                          : hasRecords
                            ? "Department has members, documents, or additional access grants"
                            : "Delete department"
                      }
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {deletingDept && (
        <ModalBackdrop>
          <Card className="flex max-h-[calc(100dvh-3rem)] w-full max-w-md flex-col gap-4 overflow-y-auto p-5">
            <div>
              <h2 className="text-base font-semibold text-content">Delete department</h2>
              <p className="mt-1 text-sm text-secondary">
                Department: <strong className="text-content">{deletingDept.name}</strong>
              </p>
            </div>

            {deletingDept.is_default ? (
              <StatusBanner tone="error" message="The default department cannot be deleted." />
            ) : (deletingDept._count?.users ?? 0) > 0 ||
              (deletingDept._count?.documents ?? 0) > 0 ||
              (deletingDept._count?.authorized_users ?? 0) > 0 ? (
              <StatusBanner
                tone="error"
                title="Cannot delete this department"
                message={`Has ${deletingDept._count?.users ?? 0} member(s), ${deletingDept._count?.documents ?? 0} document(s), and ${deletingDept._count?.authorized_users ?? 0} additional access grant(s). Reassign them first.`}
              />
            ) : (
              <p className="text-sm text-secondary">
                Are you sure you want to delete this department? This action is permanent.
              </p>
            )}

            {deleteError && <StatusBanner tone="error" message={deleteError} />}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deleting}
                onClick={() => setDeletingDept(null)}
              >
                {deletingDept.is_default ||
                (deletingDept._count?.users ?? 0) > 0 ||
                (deletingDept._count?.documents ?? 0) > 0 ||
                (deletingDept._count?.authorized_users ?? 0) > 0
                  ? "Close"
                  : "Cancel"}
              </Button>
              {!deletingDept.is_default &&
                (deletingDept._count?.users ?? 0) === 0 &&
                (deletingDept._count?.documents ?? 0) === 0 &&
                (deletingDept._count?.authorized_users ?? 0) === 0 && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={deleting}
                    onClick={handleDelete}
                  >
                    {deleting ? "Deleting…" : "Delete department"}
                  </Button>
                )}
            </div>
          </Card>
        </ModalBackdrop>
      )}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
