import { useEffect, useRef, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";

function Documents({ result, paginate, busy }) {
  return (
    <>
      {result.documents.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead className="bg-subtle text-muted">
              <tr><th className="p-3" scope="col">Document</th><th className="p-3" scope="col">Eligibility</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {result.documents.map((doc) => (
                <tr key={doc.id}>
                  <th scope="row" className="w-2/5 p-3 align-top font-medium wrap-anywhere">
                    {doc.filename}
                    <span className="mt-1 block text-xs font-normal text-muted">{doc.department}</span>
                  </th>
                  <td className="p-3 align-top">
                    <span className={`inline-block rounded px-2 py-1 text-xs font-medium ${doc.eligible ? "bg-success-subtle text-success" : "bg-subtle text-muted"}`}>
                      {doc.eligible ? "Eligible" : "Excluded"}
                    </span>
                    {doc.reason && <p className="mt-1.5 text-xs text-muted">{doc.reason}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="p-4 text-sm text-muted">There are no documents in this view.</p>}
      {(result.cursors.length > 1 || result.next_cursor) && (
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
          <Button type="button" variant="secondary" disabled={busy || result.cursors.length < 2}
            onClick={() => paginate(result, result.cursors.slice(0, -1))}>Previous</Button>
          <span className="text-xs text-muted">Page {result.cursors.length}</span>
          <Button type="button" variant="secondary" disabled={busy || !result.next_cursor}
            onClick={() => paginate(result, [...result.cursors, result.next_cursor])}>Next</Button>
        </div>
      )}
    </>
  );
}

function Chunks({ chunks }) {
  if (!chunks.length) return <p className="p-4 text-sm text-muted">No eligible text chunks matched this query.</p>;
  return (
    <ol className="divide-y divide-line">
      {chunks.map((chunk) => (
        <li key={chunk.chunk_id} className="p-4">
          <details>
            <summary className="wrap-anywhere text-sm font-medium">{chunk.filename}</summary>
            <p className="ml-4 mt-1 text-xs text-muted">
              {chunk.sheet_name ? `${chunk.sheet_name} · row ${chunk.page_num}` : `Page ${chunk.page_num}`}
              {` · RRF score ${chunk.score.toFixed(6)}`}
            </p>
            <p className="ml-4 mt-3 whitespace-pre-wrap wrap-anywhere rounded-md bg-subtle p-3 text-sm">{chunk.text}</p>
          </details>
        </li>
      ))}
    </ol>
  );
}

export default function PermissionSimulator() {
  const [options, setOptions] = useState(null);
  const [kind, setKind] = useState("");
  const [roleId, setRoleId] = useState("");
  const [userId, setUserId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState("documents");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRun = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch(`/ai/permission-simulator/options?user_query=${encodeURIComponent(userQuery)}`, { signal: controller.signal })
        .then((data) => { if (!controller.signal.aborted) setOptions({ ...data, userQuery }); })
        .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    }, userQuery ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [userQuery]);

  useEffect(() => () => activeRun.current?.abort(), []);

  const mode = kind || (options?.can_simulate_roles ? "role" : "user");
  const roles = options?.roles || [];
  const users = options?.userQuery === userQuery ? options.users : [];
  const role = roles.find(({ id }) => id === roleId) || roles[0];
  const departments = (options?.departments || []).filter(({ id }) => role?.scope !== "department" || id === role.department_id);
  const department = departments.find(({ id }) => id === departmentId) || departments[0];
  const user = users.find(({ id }) => id === userId);
  const selection = mode === "user" ? (user && { kind: mode, user_id: user.id }) :
    (role && (role.is_owner || department) && { kind: mode, role_id: role.id, department_id: role.is_owner ? null : department.id });

  async function run(request, cursors) {
    if (activeRun.current) return;
    const controller = new AbortController();
    activeRun.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await apiFetch("/ai/permission-simulator", {
        method: "POST", body: JSON.stringify({ ...request, after: cursors.at(-1) }), signal: controller.signal,
      });
      if (!controller.signal.aborted) setResult({ ...data, request, cursors });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      activeRun.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (!selection || !query.trim()) return;
    setTab("documents");
    run({ selection, query: query.trim() }, [null]);
  }

  return (
    <PageTransition className="page-stack max-w-7xl">
      <header className="page-heading">
        <h1>Permission Simulator</h1>
        <p className="text-sm text-muted">Check which documents and text chunks a user or role can retrieve within your own access.</p>
      </header>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(19rem,25rem)_minmax(0,1fr)]">
        <Card className="p-4 sm:p-5">
          <form onSubmit={submit}>
            <fieldset disabled={busy || !options} className="space-y-4">
              <legend className="mb-3 text-lg font-semibold">Simulation scope</legend>
              <label className="flex flex-col gap-1 text-sm font-medium">
                Simulate as
                <select className="form-control" value={options ? mode : ""} onChange={(event) => {
                  setKind(event.target.value); setResult(null);
                }}>
                  {!options && <option value="">Loading access options…</option>}
                  {options?.can_simulate_roles && <option value="role">Role</option>}
                  {options?.can_simulate_users && <option value="user">User</option>}
                </select>
              </label>
              {mode === "user" && options?.can_simulate_users && (
                <>
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    Find user by email
                    <input type="search" className="form-control" value={userQuery} maxLength={128}
                      onChange={(event) => { setUserQuery(event.target.value); setUserId(""); setResult(null); }} />
                  </label>
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    User
                    <select className="form-control" value={user?.id || ""} onChange={(event) => {
                      setUserId(event.target.value); setResult(null);
                    }}>
                      <option value="">{options.userQuery !== userQuery ? "Searching…" : users.length ? "Choose a user" : "No matching users"}</option>
                      {users.map((member) => <option key={member.id} value={member.id}>{member.email}{member.active ? "" : " (inactive)"}</option>)}
                    </select>
                    {options.users_more && <span className="text-xs font-normal text-muted">Search by email to narrow the list.</span>}
                  </label>
                </>
              )}
              {mode === "role" && (
                <>
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    Role
                    <select className="form-control" value={role?.id || ""} onChange={(event) => {
                      setRoleId(event.target.value); setResult(null);
                    }}>
                      {!roles.length && <option value="">No eligible roles</option>}
                      {roles.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  {!role?.is_owner && (
                    <label className="flex flex-col gap-1 text-sm font-medium">
                      Department
                      <select className="form-control" value={department?.id || ""} onChange={(event) => {
                        setDepartmentId(event.target.value); setResult(null);
                      }}>
                        {!departments.length && <option value="">No eligible departments</option>}
                        {departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                      </select>
                    </label>
                  )}
                </>
              )}
              <label className="flex flex-col gap-1 text-sm font-medium">
                Query
                <textarea className="form-control min-h-24 resize-y" required maxLength={2000} value={query}
                  onChange={(event) => setQuery(event.target.value)} placeholder="Enter a search query" />
              </label>
              <Button type="submit" className="w-full" disabled={!selection || !query.trim()}>
                {busy ? "Checking access…" : "Run simulation"}
              </Button>
            </fieldset>
          </form>
        </Card>
        {result ? (
          <Card className="overflow-hidden">
            <div className="space-y-1 border-b border-line p-4">
              <h2 className="wrap-anywhere text-lg">{result.subject}</h2>
              <p className="wrap-anywhere text-sm text-muted">{result.request.query}</p>
              <p className="text-xs text-muted">Generation calls · 0</p>
            </div>
            <div className="flex gap-1 border-b border-line bg-subtle p-2" role="group" aria-label="Simulation results">
              {[['documents', 'Documents'], ['chunks', 'Matching chunks']].map(([key, label]) => (
                <Button type="button" variant="ghost" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}
                  className={tab === key ? "border border-line bg-surface text-content" : ""}>{label}</Button>
              ))}
            </div>
            {tab === "documents" ? <Documents result={result} busy={busy} paginate={(page, cursors) => run(page.request, cursors)} />
              : <Chunks chunks={result.chunks} />}
          </Card>
        ) : (
          <Card className="flex min-h-48 items-center justify-center p-5 text-center">
            <p role="status" className="text-sm text-muted">{busy ? "Checking document and chunk access…" : "Run a simulation to see eligible documents, exclusions, and matching chunks."}</p>
          </Card>
        )}
      </div>
    </PageTransition>
  );
}
