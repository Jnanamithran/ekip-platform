import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import ModalBackdrop from "../components/motion/ModalBackdrop";
import PageTransition from "../components/motion/PageTransition";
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
import Button from "../components/ui/Button";
import Checkbox from "../components/ui/Checkbox";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import Badge, { RoleBadge } from "../components/ui/Badge";
import Avatar from "../components/ui/Avatar";
import { useAuth } from "../lib/AuthContext";

export default function ManageUsers({ embedded = false }) {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    email: "",
    role_id: "",
    department_id: "",
    additional_department_ids: [],
  });
  const [newUser, setNewUser] = useState({
    email: "",
    password: "",
    role_id: "",
    department_id: "",
    additional_department_ids: [],
  });
  const [tempPw, setTempPw] = useState(null);
  const [copied, setCopied] = useState(false);

  const deptName = useCallback(
    (id) => departments.find((d) => d.id === id)?.name ?? id,
    [departments]
  );

  const manageableDepartments = departments.filter(
    (department) =>
      currentUser?.is_owner ||
      currentUser?.role_scope !== "department" ||
      department.id === currentUser?.role_department_id ||
      currentUser?.department_ids?.includes(department.id)
  );

  function assignableRolesForDepartment(departmentId) {
    return roles.filter((role) => {
      if (!role.can_assign) return false;
      if (role.scope !== "department") return true;
      return (
        role.department_id === departmentId &&
        (currentUser?.is_owner ||
          (currentUser?.permissions?.includes("departments:manage") &&
            currentUser?.department_ids?.includes(role.department_id)))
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
        role_id:
          rolesData.roles.find((role) => role.id === current.role_id && role.can_assign)?.id ||
          rolesData.roles.find((role) => role.can_assign && role.scope !== "department")?.id ||
          "",
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    getDepartments()
      .then((d) => setDepartments(d.departments ?? (Array.isArray(d) ? d : [])))
      .catch((err) => setError(err.message));
  }, [load]);

  async function run(user, fn) {
    setBusyId(user.id);
    setNotice("");
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(user) {
    setEditingId(user.id);
    setForm({
      email: user.email,
      role_id: user.role_id,
      department_id: user.department_id ?? "",
      additional_department_ids: user.additional_department_ids ?? [],
    });
  }

  function saveEdit(user) {
    const body = {};
    if (form.email.trim().toLowerCase() !== user.email) body.email = form.email.trim();
    if (form.role_id !== user.role_id) body.role_id = form.role_id;
    if (form.department_id && form.department_id !== user.department_id) {
      body.department_id = form.department_id;
    }
    const nextAdditional = (form.additional_department_ids || []).filter(
      (id) => id && id !== (form.department_id || user.department_id)
    );
    const prevAdditional = user.additional_department_ids || [];
    if (
      JSON.stringify([...new Set(nextAdditional)].sort()) !==
      JSON.stringify([...new Set(prevAdditional)].sort())
    ) {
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

  async function createUser(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusyId("new-user");
    try {
      const { user: created } = await createAdminUser(newUser);
      setUsers((previous) => [{ ...created, can_manage: true }, ...previous]);
      setNewUser({
        email: "",
        password: "",
        role_id: assignableRolesForDepartment("")[0]?.id || "",
        department_id: "",
        additional_department_ids: [],
      });
      setNotice("User created.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  function toggleActive(user) {
    const makeActive = user.active === false;
    if (!makeActive && !window.confirm(`Deactivate ${user.email}? They will be signed out.`)) {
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

  function resetPw(user) {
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
      await navigator.clipboard.writeText(tempPw.password);
      setCopied(true);
    } catch {
      setError("Could not copy. Select and copy the password manually.");
    }
  }

  const usersByDepartment = Object.entries(
    users.reduce((groups, managedUser) => {
      const departmentId = managedUser.department_id || "";
      if (!groups[departmentId]) groups[departmentId] = [];
      groups[departmentId].push(managedUser);
      return groups;
    }, {})
  ).sort(([firstId], [secondId]) => deptName(firstId).localeCompare(deptName(secondId)));

  const content = (
    <div className="page-stack max-w-4xl">
      {!embedded && (
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Manage users</h1>
          <p className="text-sm text-secondary">
            Create organization-specific roles, assign them to users, and manage their accounts.
          </p>
        </div>
      )}

      {notice && (
        <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />
      )}
      {error && !loading && (
        <StatusBanner tone="error" message={error} onRetry={load} onDismiss={() => setError("")} />
      )}

      <Card className="p-5">
        <form onSubmit={createUser} className="grid gap-3 sm:grid-cols-2">
          <h2 className="text-sm font-semibold text-content sm:col-span-2">Add a user</h2>
          <input
            required
            type="email"
            placeholder="Email address"
            className="form-control"
            value={newUser.email}
            onChange={(event) => setNewUser({ ...newUser, email: event.target.value })}
          />
          <input
            required
            type="password"
            placeholder="Temporary password"
            className="form-control"
            value={newUser.password}
            onChange={(event) => setNewUser({ ...newUser, password: event.target.value })}
          />
          <Select
            required
            aria-label="Role"
            value={newUser.role_id}
            onChange={(event) => setNewUser({ ...newUser, role_id: event.target.value })}
          >
            <option value="">Select a role</option>
            {assignableRoles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
                {role.scope === "department" ? ` — ${deptName(role.department_id)}` : ""}
              </option>
            ))}
          </Select>
          <Select
            required
            aria-label="Department"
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
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>

          <div className="sm:col-span-2">
            <p className="mb-2 text-xs font-medium text-muted">Additional departments (optional)</p>
            <div className="flex flex-wrap gap-3">
              {manageableDepartments
                .filter((department) => department.id !== newUser.department_id)
                .map((department) => (
                  <Checkbox
                    key={department.id}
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
                    label={department.name}
                  />
                ))}
            </div>
          </div>

          <div className="sm:col-span-2">
            <Button
              type="submit"
              size="sm"
              disabled={busyId === "new-user" || !assignableRoles.length || !departments.length}
            >
              {busyId === "new-user" ? "Creating…" : "Create user"}
            </Button>
          </div>
          {!assignableRoles.length && (
            <p className="text-xs text-muted sm:col-span-2">
              Create a role in the Roles tab before adding users.
            </p>
          )}
        </form>
      </Card>

      <Card className="divide-y divide-line overflow-hidden">
        {loading ? (
          <p className="px-5 py-6 text-sm text-muted">Loading users…</p>
        ) : users.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">No users found.</p>
        ) : (
          usersByDepartment.map(([departmentId, departmentUsers]) => (
            <section key={departmentId || "unassigned"}>
              <h2 className="sticky top-0 z-10 border-b border-line bg-rail px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-secondary">
                {departmentId ? deptName(departmentId) : "Unassigned"}
                <span className="ml-2 font-mono text-[11px] font-normal text-muted">
                  {departmentUsers.length} {departmentUsers.length === 1 ? "user" : "users"}
                </span>
              </h2>
              {departmentUsers.map((user) => {
                const inactive = user.active === false;
                const busy = busyId === user.id;
                const editing = editingId === user.id;
                return (
                  <div
                    key={user.id}
                    className="flex min-h-16 flex-col gap-3 border-b border-line px-5 py-4 last:border-b-0"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar name={user.email} size="sm" />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span
                          className={`text-sm font-medium wrap-anywhere ${
                            inactive ? "text-muted" : "text-content"
                          }`}
                        >
                          {user.email}
                        </span>
                        <span className="text-xs text-muted">
                          {deptName(user.department_id)}
                          {user.additional_departments?.length
                            ? ` + ${user.additional_departments
                                .map((d) => d.name || deptName(d.id))
                                .join(", ")}`
                            : ""}
                          {user.role_scope === "department"
                            ? ` · ${deptName(user.role_department_id)} role`
                            : " · Organization-wide role"}
                        </span>
                      </div>
                      {inactive && <Badge tone="warning">Inactive</Badge>}
                      <RoleBadge role={user.role} />
                    </div>

                    {editing ? (
                      <div className="flex flex-col gap-2.5 sm:pl-10">
                        <input
                          className="form-control"
                          type="email"
                          value={form.email}
                          onChange={(e) => setForm({ ...form, email: e.target.value })}
                        />
                        <div className="grid gap-2 min-[420px]:grid-cols-2">
                          <Select
                            value={form.role_id}
                            disabled={user.id === currentUser?.user_id}
                            onChange={(e) => setForm({ ...form, role_id: e.target.value })}
                          >
                            {!assignableRolesForDepartment(
                              form.department_id || user.department_id
                            ).some((role) => role.id === user.role_id) && (
                              <option value={user.role_id} disabled>
                                {user.role}
                              </option>
                            )}
                            {assignableRolesForDepartment(
                              form.department_id || user.department_id
                            ).map((role) => (
                              <option key={role.id} value={role.id}>
                                {role.name}
                                {role.scope === "department"
                                  ? ` — ${deptName(role.department_id)}`
                                  : ""}
                              </option>
                            ))}
                          </Select>
                          <Select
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
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="flex flex-wrap gap-3 pl-0.5">
                          {manageableDepartments
                            .filter(
                              (department) =>
                                department.id !== (form.department_id || user.department_id)
                            )
                            .map((department) => (
                              <Checkbox
                                key={department.id}
                                checked={form.additional_department_ids.includes(department.id)}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  setForm((current) => ({
                                    ...current,
                                    additional_department_ids: checked
                                      ? [...current.additional_department_ids, department.id]
                                      : current.additional_department_ids.filter(
                                          (id) => id !== department.id
                                        ),
                                  }));
                                }}
                                label={department.name}
                              />
                            ))}
                        </div>
                        <div className="flex gap-2">
                          <Button type="button" size="sm" disabled={busy} onClick={() => saveEdit(user)}>
                            Save
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : user.can_manage && user.id !== currentUser?.user_id ? (
                      <div className="flex flex-wrap gap-2 sm:pl-10">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => startEdit(user)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => resetPw(user)}
                        >
                          Reset password
                        </Button>
                        <Button
                          type="button"
                          variant={inactive ? "secondary" : "danger"}
                          size="sm"
                          disabled={busy}
                          onClick={() => toggleActive(user)}
                        >
                          {inactive ? "Reactivate" : "Deactivate"}
                        </Button>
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
          <Card className="flex max-h-[calc(100dvh-3rem)] w-full max-w-sm flex-col gap-3 overflow-y-auto p-5">
            <h2 className="text-base font-semibold text-content">Temporary password</h2>
            <p className="text-sm text-secondary">
              For <span className="font-medium text-content">{tempPw.email}</span>. Share it securely—it will not be shown again.
            </p>
            <code className="select-all break-all rounded-lg border border-line bg-rail px-3 py-2.5 font-mono text-xs text-content">
              {tempPw.password}
            </code>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" size="sm" onClick={copyPw}>
                {copied ? (
                  <>
                    <Check className="size-3.5 text-success" strokeWidth={2} />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" strokeWidth={1.75} />
                    Copy
                  </>
                )}
              </Button>
              <Button type="button" size="sm" onClick={() => setTempPw(null)}>
                Done
              </Button>
            </div>
          </Card>
        </ModalBackdrop>
      )}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
