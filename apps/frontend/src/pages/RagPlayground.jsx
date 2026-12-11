import { useEffect, useRef, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";

const TUNING = [
  { key: "candidate_k", label: "Candidates per retriever", value: "20", min: 1, max: 40 },
  { key: "top_k", label: "Fused top-k", value: "12", min: 1, max: 40 },
  { key: "context_k", label: "Prompt passages", value: "4", min: 1, max: 4 },
  { key: "dense_weight", label: "Dense weight", value: "1", min: 0, max: 5, step: "any" },
  { key: "bm25_weight", label: "BM25 weight", value: "1", min: 0, max: 5, step: "any" },
  { key: "min_dense_score", label: "Minimum dense score", value: "", min: -1, max: 1, step: "any" },
  { key: "min_bm25_score", label: "Minimum BM25 score", value: "", min: 0, step: "any" },
  { key: "min_reranker_score", label: "Minimum reranker score", value: "", step: "any" },
];
const DEFAULT_SETTINGS = Object.fromEntries(TUNING.map(({ key, value }) => [key, value]));
const STAGES = {
  dense: "Dense",
  bm25: "BM25",
  rrf: "RRF",
  reranker: "Reranker",
};
const TIMINGS = {
  ...STAGES, authorize: "Access check", reauthorize: "Pre-model check", generation: "Generation",
  citations: "Citations", release_check: "Release check", total: "Total",
};

function PassageList({ passages, contextIds }) {
  if (!passages.length) return <p className="p-5 text-sm text-muted">No passages at this stage.</p>;
  return (
    <ol className="divide-y divide-line">
      {passages.map((passage, index) => (
        <li key={passage.chunk_id}>
          <details className="group px-4 py-3 sm:px-5">
            <summary className="list-none [&::-webkit-details-marker]:hidden">
              <span className="grid grid-cols-[2ch_minmax(0,1fr)_auto_1ch] items-start gap-3">
                <span className="font-mono text-sm text-muted">{index + 1}</span>
                <span className="min-w-0">
                  <span className="block wrap-anywhere text-sm font-medium text-content">{passage.filename}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {passage.sheet_name ? `${passage.sheet_name} · row ${passage.page_num}` : `Page ${passage.page_num}`}
                    {contextIds.has(passage.chunk_id) && " · In final prompt"}
                  </span>
                </span>
                <span className="rounded bg-subtle px-2 py-1 font-mono text-xs text-content">{passage.score.toFixed(6)}</span>
                <span aria-hidden="true" className="text-muted group-open:rotate-90">›</span>
              </span>
            </summary>
            <p className="mt-3 whitespace-pre-wrap wrap-anywhere rounded-md bg-subtle p-3 text-sm text-content">{passage.text}</p>
          </details>
        </li>
      ))}
    </ol>
  );
}

function Trace({ result, tab, selectTab }) {
  const { trace, scope, query } = result;
  const views = { answer: "Answer", ...STAGES, prompt: "Final prompt" };
  return (
    <div className="min-w-0 space-y-4">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg">Run trace</h2>
            <p className="mt-1 text-sm text-muted">{scope}</p>
            <p className="mt-2 wrap-anywhere text-sm text-content">{query}</p>
          </div>
          <span className="rounded bg-accent-subtle px-2 py-1 font-mono text-sm text-accent">{trace.timings_ms.total} ms</span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(trace.timings_ms).filter(([stage]) => stage !== "total").map(([stage, ms]) => (
            <div key={stage} className="rounded-md border border-line px-3 py-2">
              <dt className="text-xs text-muted">{TIMINGS[stage] || stage}</dt>
              <dd className="mt-0.5 font-mono text-sm">{ms} ms</dd>
            </div>
          ))}
        </dl>
        <details className="mt-4 border-t border-line pt-3 text-sm">
          <summary className="font-medium">Settings used</summary>
          <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {TUNING.map(({ key, label }) => (
              <div key={key}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-mono text-xs">{trace.settings[key] ?? "Off"}</dd>
              </div>
            ))}
          </dl>
        </details>
      </Card>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap gap-1 border-b border-line bg-subtle p-2" aria-label="Trace views" role="group">
          {Object.entries(views).map(([key, label]) => (
            <Button key={key} type="button" variant="ghost" aria-pressed={tab === key}
              className={tab === key ? "border border-line bg-surface text-content" : ""}
              onClick={() => selectTab(key)}>
              {label}
              {key in STAGES && <span className="font-mono text-xs text-muted">{trace.stages[key].length}</span>}
            </Button>
          ))}
        </div>
        {tab === "answer" && (
          <div className="space-y-4 p-4 sm:p-5">
            <h2 className="text-sm text-muted">{trace.model}</h2>
            <p className="whitespace-pre-wrap wrap-anywhere text-sm">{trace.answer}</p>
            {trace.sources.length > 0 && (
              <ul aria-label="Citations" className="divide-y divide-line rounded-md border border-line">
                {trace.sources.map((source) => (
                  <li key={source.source_num} className="wrap-anywhere px-3 py-2 text-sm">
                    <span className="font-mono text-xs text-muted">[{source.source_num}] </span>
                    {source.filename} · {source.sheet_name ? `${source.sheet_name} row ${source.page_num}` : `page ${source.page_num}`}
                    {source.version_number && ` · Version ${source.version_number}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {tab === "prompt" && (
          trace.prompt ? (
            <div className="space-y-4 p-4 sm:p-5">
              {Object.entries(trace.prompt).map(([role, content]) => (
                <section key={role}>
                  <h2 className="mb-2 text-sm capitalize">{role} message</h2>
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-subtle p-3 text-xs">{content}</pre>
                </section>
              ))}
            </div>
          ) : <p className="p-5 text-sm text-muted">No model prompt was sent for this result.</p>
        )}
        {tab in STAGES && <PassageList passages={trace.stages[tab]} contextIds={new Set(trace.context_chunk_ids)} />}
      </Card>
    </div>
  );
}

export default function RagPlayground() {
  const [options, setOptions] = useState(null);
  const [roleId, setRoleId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [query, setQuery] = useState("");
  const [values, setValues] = useState(DEFAULT_SETTINGS);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState("answer");
  const activeRun = useRef(null);

  useEffect(() => {
    const request = new AbortController();
    apiFetch("/ai/playground/options", { signal: request.signal })
      .then(setOptions)
      .catch((failure) => { if (!request.signal.aborted) setError(failure.message); });
    return () => {
      request.abort();
      activeRun.current?.abort();
    };
  }, []);

  const roles = options?.roles || [];
  const role = roles.find(({ id }) => id === roleId) || roles[0];
  const departments = (options?.departments || []).filter(({ id }) => role?.scope !== "department" || id === role.department_id);
  const department = departments.find(({ id }) => id === departmentId) || departments[0];

  async function run(event) {
    event.preventDefault();
    if (activeRun.current || !role || (!role.is_owner && !department) || !query.trim()) return;
    const settings = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === "" ? null : Number(value)]));
    if (settings.context_k > settings.top_k || settings.top_k > settings.candidate_k) {
      setError("Prompt passages must fit within fused top-k and the candidate limit.");
      return;
    }
    if (settings.dense_weight === 0 && settings.bm25_weight === 0) {
      setError("Set at least one fusion weight above zero.");
      return;
    }
    const request = new AbortController();
    activeRun.current = request;
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const trace = await apiFetch("/ai/playground", {
        method: "POST", signal: request.signal,
        body: JSON.stringify({ role_id: role.id, department_id: role.is_owner ? null : department.id, query, settings }),
      });
      if (!request.signal.aborted) {
        setResult({ trace, query: query.trim(), scope: `${role.name} · ${role.is_owner ? "Current workspace" : department.name}` });
        setTab("answer");
      }
    } catch (failure) {
      if (!request.signal.aborted) setError(failure.message);
    } finally {
      activeRun.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return (
    <PageTransition className="page-stack max-w-7xl">
      <header className="page-heading">
        <h1>RAG Playground</h1>
        <p className="text-sm text-muted">Inspect text retrieval and tune one run at a time. Results use the selected role and your own document access.</p>
      </header>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(19rem,25rem)_minmax(0,1fr)]">
        <Card className="p-4 sm:p-5">
          <form onSubmit={run}>
            <fieldset disabled={busy || !roles.length} className="space-y-4">
              <legend className="mb-3 text-lg font-semibold">Test query</legend>
              <label className="flex flex-col gap-1 text-sm font-medium">
                Role
                <select className="form-control" value={role?.id || ""} onChange={(event) => {
                  setRoleId(event.target.value);
                  setResult(null);
                }}>
                  {!roles.length && <option value="">{options ? "No eligible roles" : "Loading roles…"}</option>}
                  {roles.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              {!role?.is_owner && (
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Department
                  <select className="form-control" value={department?.id || ""} onChange={(event) => {
                    setDepartmentId(event.target.value);
                    setResult(null);
                  }}>
                    {!departments.length && <option value="">No eligible departments</option>}
                    {departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1 text-sm font-medium">
                Question
                <textarea className="form-control min-h-24 resize-y" required maxLength={2000} value={query}
                  onChange={(event) => setQuery(event.target.value)} placeholder="Ask a question about your documents" />
              </label>
              <details className="rounded-md border border-line px-3 py-2.5">
                <summary className="text-sm font-medium">Retrieval tuning</summary>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {TUNING.map(({ key, label, value, ...limits }) => (
                    <label key={key} className="flex min-w-0 flex-col gap-1 text-xs font-medium">
                      {label}
                      <input className="form-control w-full" type="number" {...limits}
                        value={values[key]} required={value !== ""} placeholder={value === "" ? "Off" : undefined}
                        onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
                    </label>
                  ))}
                </div>
                <Button type="button" variant="ghost" className="mt-2" onClick={() => setValues(DEFAULT_SETTINGS)}>Reset tuning</Button>
              </details>
              <Button type="submit" className="w-full" disabled={!query.trim() || (!role?.is_owner && !department)}>
                {busy ? "Running query…" : "Run query"}
              </Button>
            </fieldset>
          </form>
        </Card>
        {result ? <Trace result={result} tab={tab} selectTab={setTab} /> : (
          <Card className="flex min-h-48 items-center justify-center p-5 text-center">
            <p role="status" className="text-sm text-muted">{busy ? "Building the retrieval trace…" : "Run a test query to inspect the retrieval trace."}</p>
          </Card>
        )}
      </div>
    </PageTransition>
  );
}
