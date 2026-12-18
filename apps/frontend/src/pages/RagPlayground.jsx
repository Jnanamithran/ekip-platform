import { useEffect, useRef, useState } from "react";
import { FlaskConical } from "lucide-react";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import { apiFetch } from "../lib/apiClient";

const TUNING = [
  { key: "candidate_k", label: "Passages per search", description: "How many matches each search method can return.", value: "20", min: 1, max: 40 },
  { key: "top_k", label: "Passages to recheck", description: "How many combined matches are checked again for relevance.", value: "12", min: 1, max: 40 },
  { key: "context_k", label: "Passages for the answer", description: "How many passages can be sent to the model.", value: "4", min: 1, max: 4 },
  { key: "dense_weight", label: "Meaning weight", description: "How much meaning matches influence the combined order.", value: "1", min: 0, max: 5, step: "any" },
  { key: "bm25_weight", label: "Keyword weight", description: "How much keyword matches influence the combined order.", value: "1", min: 0, max: 5, step: "any" },
  { key: "min_dense_score", label: "Minimum meaning score", description: "Leave blank to keep all meaning matches.", value: "", min: -1, max: 1, step: "any" },
  { key: "min_bm25_score", label: "Minimum keyword score", description: "Leave blank to keep all keyword matches.", value: "", min: 0, step: "any" },
  { key: "min_reranker_score", label: "Minimum relevance score", description: "Leave blank to keep all passages after the relevance check.", value: "", step: "any" },
];

const DEFAULT_SETTINGS = Object.fromEntries(TUNING.map(({ key, value }) => [key, value]));

const SEARCH_FOCUSES = [
  { id: "balanced", label: "Balanced", description: "Start here for most questions. Gives meaning and keywords equal weight.", settings: DEFAULT_SETTINGS },
  {
    id: "meaning",
    label: "Favor meaning",
    description: "Useful when documents may express the same idea in different words.",
    settings: { ...DEFAULT_SETTINGS, dense_weight: "2" },
  },
  {
    id: "keywords",
    label: "Favor keywords",
    description: "Useful when you know the names, codes, or specific terms to look for.",
    settings: { ...DEFAULT_SETTINGS, bm25_weight: "2" },
  },
];
const CUSTOM_FOCUS = { id: "custom", label: "Custom", description: "Uses the changes you made in Advanced search settings." };

const STAGES = {
  dense: { label: "Meaning matches", description: "Finds similar ideas even when the words differ." },
  bm25: { label: "Keyword matches", description: "BM25 ranks passages using matching terms and how distinctive those terms are." },
  rrf: { label: "Combined ranking", description: "Combines the two ranked lists using the chosen search weights." },
  reranker: { label: "Relevance check", description: "Reorders the combined passages by how well they match the question." },
};
const TIMINGS = {
  authorize: "Initial access check",
  reauthorize: "Pre-answer access check",
  generation: "Answer generation",
  citations: "Citations",
  release_check: "Final access check",
  total: "Total",
};

function passageLocation({ sheet_name, page_num, version_number }) {
  const location = sheet_name
    ? [sheet_name, page_num == null ? null : `Row ${page_num}`].filter(Boolean).join(" · ")
    : page_num == null
      ? null
      : `Page ${page_num}`;
  return [location, version_number == null ? null : `Version ${version_number}`]
    .filter(Boolean)
    .join(" · ");
}

function EvidencePassage({ passage, citation, id }) {
  const text = (citation?.chunk_text ?? passage.text ?? "").trim();
  const location = passageLocation(citation ?? passage);
  const long = text.length > 320;
  return (
    <li id={id} tabIndex={id ? -1 : undefined} className="rounded-lg border border-line bg-rail px-3.5 py-2.5">
      <p className="wrap-anywhere text-xs font-medium text-content">
        {citation && <span className="source-label mr-2">[{citation.source_num}]</span>}
        <span className="font-mono">{passage.filename}</span>
      </p>
      {location && <p className="mt-0.5 font-mono text-[11px] text-muted">{location}</p>}
      {long ? (
        <details className="group mt-2 text-xs">
          <summary className="cursor-pointer font-medium text-accent">
            Full passage
            <span className="mt-1 block font-normal wrap-anywhere text-secondary group-open:hidden">
              {text.slice(0, 320).trimEnd()}…
            </span>
          </summary>
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-secondary">{text}</p>
        </details>
      ) : (
        text && <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-xs text-secondary">{text}</p>
      )}
    </li>
  );
}

function Answer({ trace }) {
  const answer = trace.answer || "No answer was returned.";
  const sourceNumbers = new Set(trace.sources.map(({ source_num }) => source_num));
  const citedChunks = new Set(trace.sources.map(({ chunk_id }) => chunk_id));
  const contextIds = new Set(trace.context_chunk_ids);
  const otherPassages = trace.stages.reranker.filter(
    ({ chunk_id }) => contextIds.has(chunk_id) && !citedChunks.has(chunk_id)
  );

  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-sm font-semibold text-content">Answer</h2>
      {trace.conflict && (
        <StatusBanner
          tone="warning"
          message="The sources disagree. Review the cited passages before using this answer."
        />
      )}
      <p className="prose-response whitespace-pre-wrap wrap-anywhere text-content">
        {answer.split(/(\[SOURCE \d+\])/gi).map((part, index) => {
          if (index % 2 === 0) return part;
          const number = Number(part.match(/\d+/)?.[0]);
          return sourceNumbers.has(number) ? (
            <a key={index} href={`#playground-source-${number}`} className="source-label mx-0.5">
              [{number}]
            </a>
          ) : (
            part
          );
        })}
      </p>
      {trace.sources.length > 0 && (
        <section aria-labelledby="playground-citations">
          <h3 id="playground-citations" className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            Cited passages
          </h3>
          <ul className="space-y-2">
            {trace.sources.map((source) => (
              <EvidencePassage
                key={source.source_num}
                passage={source}
                citation={source}
                id={`playground-source-${source.source_num}`}
              />
            ))}
          </ul>
        </section>
      )}
      {otherPassages.length > 0 && (
        <section aria-labelledby="playground-other-passages">
          <h3 id="playground-other-passages" className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            {trace.sources.length ? "Other passages sent to the model" : "Passages sent to the model"}
          </h3>
          {!trace.sources.length && (
            <p className="mb-2 text-xs text-muted">The answer includes no citations.</p>
          )}
          <ul className="space-y-2">
            {otherPassages.map((passage) => (
              <EvidencePassage key={passage.chunk_id} passage={passage} />
            ))}
          </ul>
        </section>
      )}
      {!trace.sources.length && !contextIds.size && (
        <p className="text-sm text-muted">No document passages were available for the answer in this run.</p>
      )}
    </Card>
  );
}

function StagePassages({ passages, contextIds }) {
  if (!passages.length) return <p className="text-sm text-muted">No matches at this step.</p>;
  return (
    <ol className="divide-y divide-line rounded-lg border border-line bg-rail">
      {passages.map((passage) => (
        <li key={passage.chunk_id}>
          <details className="px-3.5 py-2.5">
            <summary className="cursor-pointer wrap-anywhere font-mono text-xs font-medium text-content">
              {passage.filename}
              <span className="ml-2 font-sans text-xs font-normal text-muted">
                {passageLocation(passage)}
                {Number.isFinite(passage.score) && ` · Score ${passage.score.toPrecision(4)}`}
                {contextIds.has(passage.chunk_id) && " · Sent to the model"}
              </span>
            </summary>
            <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-xs text-secondary">
              {passage.text}
            </p>
          </details>
        </li>
      ))}
    </ol>
  );
}

function TechnicalDetails({ trace }) {
  const [stage, setStage] = useState("dense");
  const contextIds = new Set(trace.context_chunk_ids);
  return (
    <Card>
      <details className="p-5">
        <summary className="cursor-pointer text-sm font-semibold text-content">
          Technical details &amp; pipeline traces
        </summary>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-rail p-1" role="group" aria-label="Search steps">
            {Object.entries(STAGES).map(([key, { label }]) => (
              <button
                key={key}
                type="button"
                aria-pressed={stage === key}
                onClick={() => setStage(key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  stage === key
                    ? "bg-surface text-content shadow-xs"
                    : "text-muted hover:text-content"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-secondary">
            {STAGES[stage].description} Scores use a different scale at each step.
          </p>
          <StagePassages passages={trace.stages[stage]} contextIds={contextIds} />
          <details className="border-t border-line pt-3 text-sm">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-secondary">
              Settings and timings
            </summary>
            {trace.model && (
              <p className="mt-2 font-mono text-xs wrap-anywhere text-muted">
                Model: {trace.model}
              </p>
            )}
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
              {TUNING.map(({ key, label }) => (
                <div key={key}>
                  <dt className="text-[11px] text-muted">{label}</dt>
                  <dd className="font-mono text-xs text-content">{trace.settings?.[key] ?? "Off"}</dd>
                </div>
              ))}
              {Object.entries(trace.timings_ms ?? {}).map(([key, ms]) => (
                <div key={key}>
                  <dt className="text-[11px] text-muted">{TIMINGS[key] || STAGES[key]?.label || key}</dt>
                  <dd className="font-mono text-xs text-content">{ms} ms</dd>
                </div>
              ))}
            </dl>
          </details>
          <details className="border-t border-line pt-3 text-sm">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-secondary">
              Prompt sent to the model
            </summary>
            {trace.prompt ? (
              Object.entries(trace.prompt).map(([role, content]) => (
                <section key={role} className="mt-2">
                  <h3 className="mb-1 text-xs font-medium capitalize text-muted">{role} message</h3>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-line bg-rail p-3 font-mono text-xs text-content">
                    {content}
                  </pre>
                </section>
              ))
            ) : (
              <p className="mt-2 text-xs text-muted">No prompt was sent in this run.</p>
            )}
          </details>
        </div>
      </details>
    </Card>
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
  const [traceHistory, setTraceHistory] = useState([]);
  const activeRun = useRef(null);
  const advancedSettings = useRef(null);

  useEffect(() => {
    const request = new AbortController();
    apiFetch("/ai/playground/options", { signal: request.signal })
      .then(setOptions)
      .catch((failure) => {
        if (!request.signal.aborted) setError(failure.message);
      });
    apiFetch("/ai/playground/traces", { signal: request.signal })
      .then(({ traces }) => {
        if (!request.signal.aborted) setTraceHistory(traces || []);
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError(failure.message);
      });
    return () => {
      request.abort();
      activeRun.current?.abort();
    };
  }, []);

  const roles = options?.roles || [];
  const role = roles.find(({ id }) => id === roleId) || roles[0];
  const departments = (options?.departments || []).filter(
    ({ id }) => role?.scope !== "department" || id === role.department_id
  );
  const department = departments.find(({ id }) => id === departmentId) || departments[0];
  const focus =
    SEARCH_FOCUSES.find(({ settings }) => TUNING.every(({ key }) => settings[key] === values[key])) ||
    CUSTOM_FOCUS;

  async function loadTrace(id) {
    setError("");
    try {
      const trace = await apiFetch(`/ai/playground/traces/${encodeURIComponent(id)}`);
      setResult({ trace, query: trace.query, focus: "Saved trace", scope: "Previously authorized run" });
    } catch (failure) {
      setError(failure.message);
      setTraceHistory((history) => history.filter((item) => item.id !== id));
    }
  }

  async function run(event) {
    event.preventDefault();
    if (activeRun.current || !role || (!role.is_owner && !department) || !query.trim()) return;
    const settings = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, value === "" ? null : Number(value)])
    );
    if (settings.context_k > settings.top_k || settings.top_k > settings.candidate_k) {
      advancedSettings.current.open = true;
      setError(
        "Passages for the answer must fit within passages to recheck, and those must fit within passages per search."
      );
      return;
    }
    if (settings.dense_weight === 0 && settings.bm25_weight === 0) {
      advancedSettings.current.open = true;
      setError("Set the meaning weight or keyword weight above zero.");
      return;
    }
    const request = new AbortController();
    activeRun.current = request;
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const trace = await apiFetch("/ai/playground", {
        method: "POST",
        signal: request.signal,
        body: JSON.stringify({
          role_id: role.id,
          department_id: role.is_owner ? null : department.id,
          query,
          settings,
        }),
      });
      if (!request.signal.aborted) {
        setResult({
          trace,
          query: query.trim(),
          focus: focus.label,
          scope: `${role.name} · ${role.is_owner ? "Current workspace" : department.name}`,
        });
        setTraceHistory((history) =>
          [
            {
              id: trace.id,
              query: trace.query,
              created_at: trace.created_at,
              latency_ms: trace.timings_ms?.total,
              prompt_tokens: trace.token_counts?.prompt,
              output_tokens: trace.token_counts?.output,
            },
            ...history.filter((item) => item.id !== trace.id),
          ].slice(0, 50)
        );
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
        <h1 className="text-2xl font-semibold tracking-tight text-content">RAG Playground</h1>
        <p className="text-sm text-secondary">
          Test retrieval as another role, tune hybrid search weights, and inspect pipeline traces.
        </p>
      </header>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}

      {traceHistory.length > 0 && (
        <Card className="p-4">
          <details>
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-secondary hover:text-content">
              Recent saved traces ({traceHistory.length})
            </summary>
            <ul className="mt-3 divide-y divide-line">
              {traceHistory.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-content">{item.query}</span>
                  <span className="font-mono text-[11px] text-muted">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                  <Button type="button" variant="secondary" size="sm" onClick={() => loadTrace(item.id)}>
                    Open trace
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
        <Card className="p-5">
          <form onSubmit={run}>
            <fieldset disabled={busy || !roles.length} className="space-y-3.5">
              <legend className="mb-1 text-sm font-semibold text-content">Test configuration</legend>
              <Select
                label="Role"
                value={role?.id || ""}
                aria-describedby="playground-role-help"
                onChange={(event) => {
                  setRoleId(event.target.value);
                  setResult(null);
                }}
              >
                {!roles.length && (
                  <option value="">
                    {options ? "No eligible roles" : error ? "Roles unavailable" : "Loading roles…"}
                  </option>
                )}
                {roles.map(({ id, name }) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </Select>
              <p id="playground-role-help" className="text-[11px] text-muted">
                Searches documents both you and the selected role can access.
              </p>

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

              <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                Question
                <textarea
                  className="form-control min-h-24 resize-y"
                  required
                  maxLength={2000}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Ask a question about your documents"
                />
              </label>

              <Select
                label="Search focus"
                hint={focus.description}
                value={focus.id}
                onChange={(event) => {
                  const preset = SEARCH_FOCUSES.find(({ id }) => id === event.target.value);
                  if (preset) setValues(preset.settings);
                }}
              >
                {SEARCH_FOCUSES.map(({ id, label }) => (
                  <option key={id} value={id}>{label}</option>
                ))}
                {focus === CUSTOM_FOCUS && <option value={CUSTOM_FOCUS.id}>{CUSTOM_FOCUS.label}</option>}
              </Select>

              <Button
                type="submit"
                className="w-full"
                disabled={!query.trim() || (!role?.is_owner && !department)}
              >
                <FlaskConical className="size-4" strokeWidth={1.75} aria-hidden="true" />
                {busy ? "Searching…" : "Test question"}
              </Button>

              <details
                ref={advancedSettings}
                onInvalid={(event) => {
                  event.currentTarget.open = true;
                }}
                className="border-t border-line pt-3"
              >
                <summary className="cursor-pointer text-xs font-semibold text-secondary hover:text-content">
                  Advanced search settings
                </summary>
                <div className="mt-3 space-y-2.5">
                  {TUNING.map(({ key, label, description, value, ...limits }) => (
                    <label
                      key={key}
                      className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2 text-xs font-medium text-content"
                    >
                      <span>
                        {label}
                        <span className="mt-0.5 block text-[11px] font-normal text-muted">
                          {description}
                        </span>
                      </span>
                      <input
                        className="form-control w-full font-mono"
                        type="number"
                        {...limits}
                        value={values[key]}
                        required={value !== ""}
                        placeholder={value === "" ? "Off" : undefined}
                        onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-2"
                  onClick={() => setValues(DEFAULT_SETTINGS)}
                >
                  Reset to Balanced
                </Button>
              </details>
            </fieldset>
          </form>
        </Card>

        {result ? (
          <div className="min-w-0 space-y-3">
            <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="wrap-anywhere text-sm font-medium text-content">{result.query}</p>
              <div className="flex items-center gap-1.5">
                <Badge tone="neutral">{result.scope}</Badge>
                <Badge tone="accent">{result.focus}</Badge>
              </div>
            </div>
            <Answer trace={result.trace} />
            <TechnicalDetails trace={result.trace} />
          </div>
        ) : (
          <Card className="flex min-h-48 items-center justify-center p-6 text-center">
            <p role="status" className="text-sm text-muted">
              {busy
                ? "Searching for passages and preparing an answer…"
                : "Your answer and its supporting passages will appear here."}
            </p>
          </Card>
        )}
      </div>
    </PageTransition>
  );
}
