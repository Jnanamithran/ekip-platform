import type { Department, OrganizationRole } from "../lib/viewTypes";
import type { FormEvent } from "react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
import { useCallback, useEffect, useState } from "react";
import {
  createAdminUser,
  getOrganizationRoles,
  getAdminUsers,
  getDepartments,
  updateAdminUser,
  resetUserPassword,
  setUserActive,
} from "../lib/apiClient";
import Card from "../components/ui/Card";
import Badge, { RoleBadge } from "../components/ui/Badge";
import Avatar from "../components/ui/Avatar";
import { useAuth } from "../lib/AuthContext";

interface UserForm {
  email: string;
  role_id: string;
  department_id: string;
  additional_department_ids: string[];
}

interface ManagedUser extends Omit<UserForm, "department_id" | "additional_department_ids"> {
  id: string;
  department_id?: string | null;
  additional_departments?: Department[];
  additional_department_ids?: string[] | null;
  active?: boolean;
  role?: string;
  role_is_owner?: boolean;
  role_scope?: string;
  role_department_id?: string | null;
}

const linkBtn =
  "text-xs font-medium text-accent hover:underline disabled:opacity-50";
const fieldCls =
  "form-control";

export default function ManageUsers() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<OrganizationRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<UserForm>({ email: "", role_id: "", department_id: "", additional_department_ids: [] });
  const [newUser, setNewUser] = useState<UserForm & { password: string }>({
    email: "",
    password: "",
    role_id: "",
    department_id: "",
    additional_department_ids: [],
  });
  const [tempPw, setTempPw] = useState<{ email: string; password: string } | null>(null); // { email, password }
  const [copied, setCopied] = useState(false);

  const deptName = useCallback(
    (id: string | null | undefined) => departments.find((d) => d.id === id)?.name ?? id,
    [departments]
  );
  const manageableDepartments = departments.filter((department) => (
    currentUser?.is_owner ||
    currentUser?.role_scope !== "department" ||
    department.id === currentUser?.role_department_id ||
    currentUser?.department_ids?.includes(department.id)
  ));
  function assignableRolesForDepartment(departmentId: string | null | undefined) {
    return roles.filter((role) => {
      if (
        role.is_owner ||
        (!currentUser?.is_owner &&
          !role.permissions.every((permission) => currentUser?.permissions?.includes(permission)))
      ) return false;
      if (role.scope !== "department") return true;
      return role.department_id === departmentId && (
        currentUser?.is_owner ||
        (currentUser?.permissions?.includes("departments:manage") &&
          currentUser?.department_ids?.includes(role.department_id!))
      );
    });
  }

  const assignableRoles = assignableRolesForDepartment(newUser.department_id);

  const load = useCallback(async () => {
    try {
      const [usersData, rolesData] = await Promise.all([
        getAdminUsers(),
        getOrganizationRoles(),
      ]);
      setUsers(usersData.users ?? []);
      setRoles(rolesData.roles ?? []);
      setNewUser((current) => ({
        ...current,
        role_id: current.role_id || rolesData.roles.find((role: OrganizationRole) =>
          !role.is_owner &&
          role.scope !== "department" &&
          (currentUser?.is_owner ||
            role.permissions.every((permission) => currentUser?.permissions?.includes(permission)))
        )?.id || "",
      }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    load();
    getDepartments()
      .then((d) => setDepartments(d.departments ?? (Array.isArray(d) ? d : [])))
      .catch((err) => setError(err.message));
  }, [load]);

  // Runs an action for one user, with shared busy/error handling
  async function run(user: ManagedUser, fn: () => Promise<void>) {
    setBusyId(user.id);
    setNotice("");
    setError("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(user: ManagedUser) {
    setEditingId(user.id);
    setForm({
      email: user.email,
      role_id: user.role_id,
      department_id: user.department_id ?? "",
      additional_department_ids: user.additional_department_ids ?? [],
    });
  }

  function saveEdit(user: ManagedUser) {
    // Only send fields that actually changed
    const body: Partial<UserForm> = {};
    if (form.email.trim().toLowerCase() !== user.email) body.email = form.email.trim();
    if (form.role_id !== user.role_id) body.role_id = form.role_id;
    if (form.department_id && form.department_id !== user.department_id) {
      body.department_id = form.department_id;
    }
    const nextAdditional = (form.additional_department_ids || []).filter((id) => id && id !== (form.department_id || user.department_id));
    const prevAdditional = user.additional_department_ids || [];
    if (JSON.stringify([...new Set(nextAdditional)].sort()) !== JSON.stringify([...new Set(prevAdditional)].sort())) {
      body.additional_department_ids = [...new Set(nextAdditional)];
    }

    if (!Object.keys(body).length) {
      setEditingId(null);
      return;
    }
    run(user, async () => {
      const { user: updated } = await updateAdminUser(user.id, body);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...updated } : u)));
      setEditingId(null);
      setNotice("User updated.");
    });
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusyId("new-user");
    try {
      const { user: created } = await createAdminUser(newUser);
      setUsers((previous) => [created, ...previous]);
      setNewUser({
        email: "",
        password: "",
        role_id: assignableRolesForDepartment("")[0]?.id || "",
        department_id: "",
        additional_department_ids: [],
      });
      setNotice("User created.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function toggleActive(user: ManagedUser) {
    const makeActive = user.active === false;
    if (
      !makeActive &&
      !window.confirm(`Deactivate ${user.email}? They will be signed out.`)
    ) {
      return;
    }
    run(user, async () => {
      await setUserActive(user.id, makeActive);
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, active: makeActive } : u))
      );
      setNotice(makeActive ? "User reactivated." : "User deactivated.");
    });
  }

  function resetPw(user: ManagedUser) {
    if (
      !window.confirm(
        `Reset password for ${user.email}? They will be signed out and need the new temporary password.`
      )
    ) {
      return;
    }
    run(user, async () => {
      const data = await resetUserPassword(user.id);
      setCopied(false);
      setTempPw({ email: user.email, password: data.temp_password });
    });
  }

  async function copyPw() {
    try {
      await navigator.clipboard.writeText(tempPw!.password);
      setCopied(true);
    } catch {
      setError("Could not copy. Select and copy the password manually.");
    }
  }

  const usersByDepartment = Object.entries(
    users.reduce<Record<string, ManagedUser[]>>((groups, managedUser) => {
      const departmentId = managedUser.department_id || "";
      if (!groups[departmentId]) groups[departmentId] = [];
      groups[departmentId].push(managedUser);
      return groups;
    }, {})
  ).sort(([firstId], [secondId]) =>
    deptName(firstId)!.localeCompare(deptName(secondId)!)
  );

  return (
    <PageTransition className="page-stack max-w-3xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Manage users</h1>
        <p className="text-sm text-muted">
          Create organization-specific roles, assign them to users, and manage their accounts.
        </p>
      </div>

      {notice && <p className="notice notice-success">{notice}</p>}
      {error && !loading && (
        <p className="notice notice-error">{error}</p>
      )}

      <Card className="p-4 sm:p-6">
        <form onSubmit={createUser} className="grid gap-3 sm:grid-cols-2">
          <h2 className="mb-1 text-base font-semibold text-content sm:col-span-2">Add a user</h2>
          <input
            required
            type="email"
            placeholder="Email address"
            className={fieldCls}
            value={newUser.email}
            onChange={(event) => setNewUser({ ...newUser, email: event.target.value })}
          />
          <input
            required
            type="password"
            placeholder="Temporary password"
            className={fieldCls}
            value={newUser.password}
            onChange={(event) => setNewUser({ ...newUser, password: event.target.value })}
          />
          <select
            required
            className={fieldCls}
            value={newUser.role_id}
            onChange={(event) => setNewUser({ ...newUser, role_id: event.target.value })}
          >
            <option value="">Select a role</option>
            {assignableRoles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}{role.scope === "department" ? ` — ${deptName(role.department_id)}` : ""}
              </option>
            ))}
          </select>
          <select
            required
            className={fieldCls}
            value={newUser.department_id}
            onChange={(event) => {
              const department_id = event.target.value;
              const matchingRoles = assignableRolesForDepartment(department_id);
              setNewUser((current) => ({
                ...current,
                department_id,
                role_id: matchingRoles.some((role) => role.id === current.role_id)
                  ? current.role_id
                  : matchingRoles[0]?.id || "",
              }));
            }}
          >
            <option value="">Select a department</option>
            {manageableDepartments.map((department) => (
              <option key={department.id} value={department.id}>{department.name}</option>
            ))}
          </select>
          <div className="sm:col-span-2">
            <p className="mb-1 text-xs text-muted">Additional departments (optional)</p>
            <div className="flex flex-wrap gap-3">
              {manageableDepartments
                .filter((department) => department.id !== newUser.department_id)
                .map((department) => (
                  <label key={department.id} className="flex items-center gap-1.5 text-xs text-content">
                    <input
                      type="checkbox"
                      checked={newUser.additional_department_ids.includes(department.id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setNewUser((current) => ({
                          ...current,
                          additional_department_ids: checked
                            ? [...current.additional_department_ids, department.id]
                            : current.additional_department_ids.filter((id) => id !== department.id),
                        }));
                      }}
                    />
                    {department.name}
                  </label>
                ))}
            </div>
          </div>
          <button
            className={`${linkBtn} justify-self-start`}
            type="submit"
            disabled={busyId === "new-user" || !assignableRoles.length || !departments.length}
          >
            {busyId === "new-user" ? "Creating…" : "Create user"}
          </button>
          {!assignableRoles.length && (
            <p className="text-xs text-muted sm:col-span-2">
              Create a role with Manage Roles before adding users.
            </p>
          )}
        </form>
      </Card>

      <Card className="divide-y divide-line">
        {loading ? (
          <p className="px-4 py-6 text-sm text-muted">Loading users...</p>
        ) : users.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">No users found.</p>
        ) : (
          usersByDepartment.map(([departmentId, departmentUsers]) => (
            <section key={departmentId || "unassigned"}>
              <h2 className="sticky top-0 z-10 border-b border-line bg-subtle px-4 py-3 text-sm font-semibold text-content sm:px-6">
                {departmentId ? deptName(departmentId) : "Unassigned"}
                <span className="ml-2 text-xs font-normal text-muted">
                  {departmentUsers.length} {departmentUsers.length === 1 ? "user" : "users"}
                </span>
              </h2>
              {departmentUsers.map((user) => {
                const inactive = user.active === false;
                const busy = busyId === user.id;
                const editing = editingId === user.id;
                return (
                  <div key={user.id} className="flex min-h-16 flex-col gap-3 border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
                    <div className="flex items-center gap-3">
                      <Avatar name={user.email} size="sm" />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span
                          className={`text-sm font-medium wrap-anywhere ${inactive ? "text-muted" : "text-content"}`}
                        >
                          {user.email}
                        </span>
                        <span className="text-xs text-muted">
                          {deptName(user.department_id)}
                          {user.additional_departments?.length ? ` + ${user.additional_departments.map((d) => d.name || deptName(d.id)).join(", ")}` : ""}
                          {user.role_scope === "department" ? ` · ${deptName(user.role_department_id)} role` : " · Organization-wide role"}
                        </span>
                      </div>
                      {inactive && <Badge>Inactive</Badge>}
                      <RoleBadge role={user.role} />
                    </div>

                    {editing ? (
                      <div className="flex flex-col gap-2 sm:pl-10">
                        <input
                          className={fieldCls}
                          type="email"
                          value={form.email}
                          onChange={(e) => setForm({ ...form, email: e.target.value })}
                        />
                        <div className="grid gap-2 min-[420px]:grid-cols-2">
                          <select
                            className={fieldCls}
                            value={form.role_id}
                            disabled={user.id === currentUser?.user_id}
                            onChange={(e) => setForm({ ...form, role_id: e.target.value })}
                          >
                            {assignableRolesForDepartment(form.department_id || user.department_id).map((role) => (
                              <option key={role.id} value={role.id}>
                                {role.name}{role.scope === "department" ? ` — ${deptName(role.department_id)}` : ""}
                              </option>
                            ))}
                          </select>
                          <select
                            className={`${fieldCls} flex-1`}
                            value={form.department_id}
                            onChange={(e) =>
                              setForm((current) => {
                                const department_id = e.target.value;
                                const matchingRoles = assignableRolesForDepartment(department_id);
                                return {
                                  ...current,
                                  department_id,
                                  role_id: matchingRoles.some((role) => role.id === current.role_id)
                                    ? current.role_id
                                    : matchingRoles[0]?.id || "",
                                };
                              })
                            }
                          >
                            {manageableDepartments.map((d) => (
                              <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-wrap gap-3 pl-1">
                          {manageableDepartments
                            .filter((department) => department.id !== (form.department_id || user.department_id))
                            .map((department) => (
                              <label key={department.id} className="flex items-center gap-1.5 text-xs text-content">
                                <input
                                  type="checkbox"
                                  checked={form.additional_department_ids.includes(department.id)}
                                  onChange={(event) => {
                                    const checked = event.target.checked;
                                    setForm((current) => ({
                                      ...current,
                                      additional_department_ids: checked
                                        ? [...current.additional_department_ids, department.id]
                                        : current.additional_department_ids.filter((id) => id !== department.id),
                                    }));
                                  }}
                                />
                                {department.name}
                              </label>
                            ))}
                        </div>
                        <div className="flex gap-3">
                          <button className={linkBtn} disabled={busy} onClick={() => saveEdit(user)}>
                            Save
                          </button>
                          <button className={linkBtn} onClick={() => setEditingId(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : !user.role_is_owner && user.id !== currentUser?.user_id ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-2 sm:pl-10">
                          <button className={linkBtn} disabled={busy} onClick={() => startEdit(user)}>
                            Edit
                          </button>
                          <button className={linkBtn} disabled={busy} onClick={() => resetPw(user)}>
                            Reset password
                          </button>
                          <button className={linkBtn} disabled={busy} onClick={() => toggleActive(user)}>
                            {inactive ? "Reactivate" : "Deactivate"}
                          </button>
                        </div>
                      ) : null}
                  </div>
                );
              })}
            </section>
          ))
        )}
      </Card>

      {tempPw && (
        <ModalBackdrop>
          <Card className="flex w-full max-w-sm flex-col max-h-[calc(100dvh-3rem)] gap-3 overflow-y-auto p-4 sm:p-6">
            <h2 className="text-lg text-content">Temporary password</h2>
            <p className="text-sm text-muted">
              For {tempPw.email}. Share it securely. It will not be shown again.
            </p>
            <code className="select-all break-all rounded-md border border-line px-3 py-2 text-sm text-content">
              {tempPw.password}
            </code>
            <div className="flex gap-3">
              <button className={linkBtn} onClick={copyPw}>
                {copied ? "Copied" : "Copy"}
              </button>
              <button className={linkBtn} onClick={() => setTempPw(null)}>
                Done
              </button>
            </div>
          </Card>
        </ModalBackdrop>
      )}
    </PageTransition>
  );
}
