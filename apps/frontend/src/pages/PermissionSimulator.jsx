import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import Tabs from "../components/ui/Tabs";
import { apiFetch } from "../lib/apiClient";

function Documents({ result, paginate, busy }) {
  return (
    <>
      {result.documents.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-[13px]">
            <thead className="border-b border-line bg-rail text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium" scope="col">Document</th>
                <th className="px-4 py-2.5 font-medium" scope="col">Eligibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {result.documents.map((doc) => (
                <tr key={doc.id} className="hover:bg-subtle/50">
                  <th scope="row" className="w-2/5 px-4 py-3 align-top font-medium wrap-anywhere text-content">
                    <span className="font-mono text-xs">{doc.filename}</span>
                    <span className="mt-1 block text-xs font-normal text-muted">
                      {doc.department}
                    </span>
                  </th>
                  <td className="px-4 py-3 align-top">
                    <Badge tone={doc.eligible ? "success" : "neutral"}>
                      {doc.eligible ? "Eligible" : "Excluded"}
                    </Badge>
                    {doc.reason && <p className="mt-1.5 text-xs text-secondary">{doc.reason}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-5 text-sm text-muted">There are no documents in this view.</p>
      )}
      {(result.cursors.length > 1 || result.next_cursor) && (
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || result.cursors.length < 2}
            onClick={() => paginate(result, result.cursors.slice(0, -1))}
          >
            Previous
          </Button>
          <span className="font-mono text-xs text-muted">Page {result.cursors.length}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || !result.next_cursor}
            onClick={() => paginate(result, [...result.cursors, result.next_cursor])}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}

function Chunks({ chunks }) {
  if (!chunks.length) {
    return <p className="p-5 text-sm text-muted">No eligible text chunks matched this query.</p>;
  }
  return (
    <ol className="divide-y divide-line">
      {chunks.map((chunk) => (
        <li key={chunk.chunk_id} className="p-4">
          <details>
            <summary className="cursor-pointer wrap-anywhere font-mono text-xs font-medium text-content">
              {chunk.filename}
            </summary>
            <p className="mt-1 ml-4 font-mono text-[11px] text-muted">
              {chunk.sheet_name ? `${chunk.sheet_name} · row ${chunk.page_num}` : `Page ${chunk.page_num}`}
              {` · RRF score ${chunk.score.toFixed(6)}`}
            </p>
            <p className="mt-2.5 ml-4 whitespace-pre-wrap wrap-anywhere rounded-lg border border-line bg-rail p-3 text-xs leading-relaxed text-secondary">
              {chunk.text}
            </p>
          </details>
        </li>
      ))}
    </ol>
  );
}

export default function PermissionSimulator() {
  const [params] = useSearchParams();
  const [options, setOptions] = useState(null);
  const [kind, setKind] = useState("");
  const [roleId, setRoleId] = useState("");
  const [userId, setUserId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [query, setQuery] = useState(() => params.get("query") || "");
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState("documents");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRun = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        apiFetch(`/ai/permission-simulator/options?user_query=${encodeURIComponent(userQuery)}`, {
          signal: controller.signal,
        })
          .then((data) => {
            if (!controller.signal.aborted) setOptions({ ...data, userQuery });
          })
          .catch((failure) => {
            if (!controller.signal.aborted) setError(failure.message);
          });
      },
      userQuery ? 200 : 0
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [userQuery]);

  useEffect(() => () => activeRun.current?.abort(), []);

  const mode = kind || (options?.can_simulate_roles ? "role" : "user");
  const roles = options?.roles || [];
  const users = options?.userQuery === userQuery ? options.users : [];
  const role = roles.find(({ id }) => id === roleId) || roles[0];
  const departments = (options?.departments || []).filter(
    ({ id }) => role?.scope !== "department" || id === role.department_id
  );
  const department = departments.find(({ id }) => id === departmentId) || departments[0];
  const user = users.find(({ id }) => id === userId);
  const selection =
    mode === "user"
      ? user && { kind: mode, user_id: user.id }
      : role &&
        (role.is_owner || department) && {
          kind: mode,
          role_id: role.id,
          department_id: role.is_owner ? null : department.id,
        };

  async function run(request, cursors) {
    if (activeRun.current) return;
    const controller = new AbortController();
    activeRun.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await apiFetch("/ai/permission-simulator", {
        method: "POST",
        body: JSON.stringify({ ...request, after: cursors.at(-1) }),
        signal: controller.signal,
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
        <h1 className="text-2xl font-semibold tracking-tight text-content">Permission Simulator</h1>
        <p className="text-sm text-secondary">
          Verify which documents and text chunks a user or role can retrieve within your access scope.
        </p>
      </header>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(19rem,24rem)_minmax(0,1fr)]">
        <Card className="p-5">
          <form onSubmit={submit}>
            <fieldset disabled={busy || !options} className="space-y-3.5">
              <legend className="mb-1 text-sm font-semibold text-content">Simulation scope</legend>
              <Select
                label="Simulate as"
                value={options ? mode : ""}
                onChange={(event) => {
                  setKind(event.target.value);
                  setResult(null);
                }}
              >
                {!options && <option value="">Loading access options…</option>}
                {options?.can_simulate_roles && <option value="role">Role</option>}
                {options?.can_simulate_users && <option value="user">User</option>}
              </Select>

              {mode === "user" && options?.can_simulate_users && (
                <>
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                    Find user by email
                    <input
                      type="search"
                      className="form-control"
                      value={userQuery}
                      maxLength={128}
                      placeholder="user@company.com"
                      onChange={(event) => {
                        setUserQuery(event.target.value);
                        setUserId("");
                        setResult(null);
                      }}
                    />
                  </label>
                  <Select
                    label="User"
                    hint={options.users_more ? "Search by email to narrow the list." : undefined}
                    value={user?.id || ""}
                    onChange={(event) => {
                      setUserId(event.target.value);
                      setResult(null);
                    }}
                  >
                    <option value="">
                      {options.userQuery !== userQuery
                        ? "Searching…"
                        : users.length
                          ? "Choose a user"
                          : "No matching users"}
                    </option>
                    {users.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.email}
                        {member.active ? "" : " (inactive)"}
                      </option>
                    ))}
                  </Select>
                </>
              )}

              {mode === "role" && (
                <>
                  <Select
                    label="Role"
                    value={role?.id || ""}
                    onChange={(event) => {
                      setRoleId(event.target.value);
                      setResult(null);
                    }}
                  >
                    {!roles.length && <option value="">No eligible roles</option>}
                    {roles.map(({ id, name }) => (
                      <option key={id} value={id}>{name}</option>
                    ))}
                  </Select>
                  {!role?.is_owner && (
                    <Select
                      label="Department"
                      value={department?.id || ""}
                      onChange={(event) => {
                        setDepartmentId(event.target.value);
                        setResult(null);
                      }}
                    >
                      {!departments.length && <option value="">No eligible departments</option>}
                      {departments.map(({ id, name }) => (
                        <option key={id} value={id}>{name}</option>
                      ))}
                    </Select>
                  )}
                </>
              )}

              <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                Query
                <textarea
                  className="form-control min-h-24 resize-y"
                  required
                  maxLength={2000}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Enter a search query"
                />
              </label>

              <Button type="submit" className="w-full" disabled={!selection || !query.trim()}>
                <ShieldCheck className="size-4" strokeWidth={1.75} aria-hidden="true" />
                {busy ? "Checking access…" : "Run simulation"}
              </Button>
            </fieldset>
          </form>
        </Card>

        {result ? (
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line p-5">
              <div>
                <h2 className="wrap-anywhere text-base font-semibold text-content">
                  {result.subject}
                </h2>
                <p className="mt-0.5 wrap-anywhere text-sm text-secondary">
                  {result.request.query}
                </p>
              </div>
              <Badge tone="neutral">Generation calls · 0</Badge>
            </div>
            <Tabs
              tabs={[
                { id: "documents", label: "Documents", count: result.documents?.length },
                { id: "chunks", label: "Matching chunks", count: result.chunks?.length },
              ]}
              active={tab}
              onChange={setTab}
              ariaLabel="Simulation results"
              className="bg-rail px-2"
            />
            {tab === "documents" ? (
              <Documents
                result={result}
                busy={busy}
                paginate={(page, cursors) => run(page.request, cursors)}
              />
            ) : (
              <Chunks chunks={result.chunks} />
            )}
          </Card>
        ) : (
          <Card className="flex min-h-48 items-center justify-center p-6 text-center">
            <p role="status" className="text-sm text-muted">
              {busy
                ? "Checking document and chunk access…"
                : "Run a simulation to see eligible documents, exclusions, and matching chunks."}
            </p>
          </Card>
        )}
      </div>
    </PageTransition>
  );
}
