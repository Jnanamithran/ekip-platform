import { useEffect, useState } from "react";
import { Activity, Cpu, Download, Upload } from "lucide-react";
import { apiFetch, getAccessToken } from "../lib/apiClient";
const BASE_API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

const PRESET_MODELS = [
  "qwen3.5:4b",
  "llama3.2:3b",
  "llama3.1:8b",
  "qwen2.5:14b",
  "qwen2.5-coder:7b",
  "qwen2.5-coder:14b",
];

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

const labels = {
  recall_at_k: "Recall",
  answer_accuracy: "Answer accuracy",
  citation_precision: "Citation precision",
  faithfulness: "Faithfulness",
};

export default function Models() {
  const [report, setReport] = useState(null);
  const [selection, setSelection] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [pullModelName, setPullModelName] = useState("");
  const [pulling, setPulling] = useState(false);
  const [pullProgress, setPullProgress] = useState(null);
  const [pullError, setPullError] = useState("");

  function install(data) {
    setReport(data);
    setSelection(data.selected_model || "");
  }

  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/models", { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) install(data);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, []);

  async function action(operation) {
    setPending(true);
    setError("");
    try {
      await operation();
      install(await apiFetch("/models"));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function save(event) {
    event.preventDefault();
    action(() =>
      apiFetch("/models/selection", {
        method: "PUT",
        body: JSON.stringify({ model: selection || null }),
      })
    );
  }

  function importEvaluation(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    action(async () => {
      if (file.size > 95000) throw new Error("Choose an EKIP metrics file under 95 KB.");
      const text = await file.text();
      try {
        JSON.parse(text);
      } catch {
        throw new Error("Choose a valid JSON metrics file.");
      }
      await apiFetch("/models/evaluations", { method: "POST", body: text });
    });
  }

  async function pullOllamaModel(event) {
    event.preventDefault();
    const model = pullModelName.trim();
    if (!model || pulling) return;
    setPulling(true);
    setPullError("");
    setPullProgress({ status: `Starting pull for ${model}…`, completed: 0, total: 0 });
    try {
      const token = getAccessToken();
      const response = await fetch(`${BASE_API_URL}/api/model-registry/ollama/pull`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ model }),
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Pull failed with HTTP ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";
        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith("data:")) continue;
          const payload = JSON.parse(line.slice(5).trim());
          if (payload.error) throw new Error(payload.error);
          if (payload.done) {
            finished = true;
            setPullProgress({ status: `${model} is ready!`, completed: 1, total: 1 });
          } else {
            setPullProgress({
              status: payload.status || "Downloading…",
              completed: payload.completed || 0,
              total: payload.total || 0,
            });
          }
        }
      }
      if (finished) {
        install(await apiFetch("/models"));
      }
    } catch (failure) {
      setPullError(failure.message || "Could not pull model.");
    } finally {
      setPulling(false);
    }
  }

  const activeModelName = report ? report.selected_model || report.default_model : "";

  return (
    <div className="space-y-5">
      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}
      {!report && !error && (
        <Card className="p-6 text-sm text-muted" role="status">
          Loading installed models
        </Card>
      )}
      {report && (
        <>
          <Card className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
            <form className="flex flex-wrap items-end gap-3" onSubmit={save}>
              <div className="min-w-60 flex-1">
                <Select
                  id="workspace-ask-model"
                  label="Workspace document Ask model"
                  value={selection}
                  disabled={pending}
                  onChange={(event) => setSelection(event.target.value)}
                >
                  <option value="">Service default ({report.default_model})</option>
                  {report.selected_model &&
                    !report.models.some(({ name, approved }) => name === report.selected_model && approved) && (
                      <option value={report.selected_model} disabled>
                        {report.selected_model} (unavailable)
                      </option>
                    )}
                  {report.models
                    .filter(({ approved }) => approved)
                    .map(({ name }) => (
                      <option key={name}>{name}</option>
                    ))}
                </Select>
              </div>
              <Button disabled={pending || selection === (report.selected_model || "")} type="submit">
                Save model
              </Button>
            </form>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-control bg-rail px-3.5 py-2 text-xs font-medium text-content transition-colors hover:bg-subtle">
              <Upload className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <span>Import live evaluation metrics</span>
              <input
                type="file"
                className="sr-only"
                accept=".json,application/json"
                disabled={pending}
                onChange={importEvaluation}
              />
            </label>
          </Card>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="text-sm font-semibold text-content">Pull or upgrade Ollama model</h2>
              <p className="mt-0.5 text-xs text-secondary">
                Choose a preset or enter any Ollama tag to download it directly to your local server with live progress.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_MODELS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={pulling}
                  onClick={() => setPullModelName(preset)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                    pullModelName === preset
                      ? "border-accent bg-accent-subtle text-hero-text"
                      : "border-line bg-rail text-secondary hover:border-control hover:text-content"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <form className="flex flex-wrap items-end gap-2.5" onSubmit={pullOllamaModel}>
              <div className="min-w-60 flex-1">
                <Input
                  id="pull-model-name"
                  label="Ollama model tag"
                  placeholder="e.g. qwen2.5:14b"
                  value={pullModelName}
                  disabled={pulling}
                  onChange={(event) => setPullModelName(event.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={pulling || !pullModelName.trim()}>
                <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                {pulling ? "Pulling…" : "Pull model"}
              </Button>
            </form>
            {pullError && <StatusBanner tone="error" message={pullError} onDismiss={() => setPullError("")} />}
            {pullProgress && (
              <div className="space-y-1.5 rounded-lg border border-line bg-rail p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-content">{pullProgress.status}</span>
                  {pullProgress.total > 0 && (
                    <span className="shrink-0 font-mono tabular-nums text-muted">
                      {Math.round((pullProgress.completed / pullProgress.total) * 100)}%
                      {pullProgress.total > 1 &&
                        ` · ${formatBytes(pullProgress.completed)} / ${formatBytes(pullProgress.total)}`}
                    </span>
                  )}
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-accent transition-all duration-200"
                    style={{
                      width:
                        pullProgress.total > 0
                          ? `${Math.min(100, Math.round((pullProgress.completed / pullProgress.total) * 100))}%`
                          : pulling
                            ? "15%"
                            : "0%",
                    }}
                  />
                </div>
              </div>
            )}
          </Card>

          <div className="grid gap-4">
            {report.models.map((model) => {
              const isSelected = model.name === activeModelName;
              return (
                <Card
                  className={`overflow-hidden ${isSelected ? "ring-1 ring-content/15" : ""}`}
                  key={model.name}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-rail px-5 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-content">
                        <Cpu className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold text-content">{model.name}</h2>
                        <p className="break-all font-mono text-[11px] text-muted">
                          Revision {model.config.model_digest}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={model.approved ? "success" : "neutral"}>
                        {model.approved ? "Approved" : "Installed"}
                      </Badge>
                      {isSelected && <Badge tone="neutral">Selected</Badge>}
                    </div>
                  </div>

                  <div className="space-y-4 p-5 text-sm">
                    <div className="flex items-center gap-2 rounded-lg border border-line bg-rail/60 px-3.5 py-2.5 text-xs text-secondary">
                      <Activity className="size-3.5 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                      {model.latency ? (
                        <span>
                          <span className="font-mono font-semibold tabular-nums text-content">
                            {model.latency.mean_ms} ms
                          </span>{" "}
                          mean over {model.latency.sample_count} Ask requests in 30 days
                        </span>
                      ) : (
                        <span>No measured Ask requests for this revision and configuration.</span>
                      )}
                    </div>

                    <details className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs text-secondary">
                      <summary className="cursor-pointer font-medium text-content">
                        Generation and retrieval configuration
                      </summary>
                      <dl className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <dt className="text-[11px] text-muted">Context / output</dt>
                          <dd className="mt-0.5 font-mono text-content">
                            {model.config.num_ctx} ctx · {model.config.num_predict} out
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted">Temperature / thinking</dt>
                          <dd className="mt-0.5 font-mono text-content">
                            {model.config.temperature} · {model.config.thinking ? "on" : "off"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted">Encoder</dt>
                          <dd className="mt-0.5 break-all font-mono text-content">{model.config.embedding}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-muted">Reranker</dt>
                          <dd className="mt-0.5 break-all font-mono text-content">{model.config.reranker}</dd>
                        </div>
                      </dl>
                    </details>

                    {model.evaluations.length ? (
                      <div className="space-y-2.5">
                        {model.evaluations.map((evaluation) => (
                          <div
                            key={evaluation.fixture_sha}
                            className="rounded-lg border border-line bg-rail/60 p-3.5"
                          >
                            <p className="font-mono text-[11px] font-medium text-secondary">
                              Imported evaluation · Fixture {evaluation.fixture_sha.slice(0, 12)}
                            </p>
                            <dl className="mt-2.5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                              {Object.entries(evaluation.scores).map(([key, value]) => (
                                <div
                                  key={key}
                                  className="rounded-md border border-line bg-surface px-3 py-2"
                                >
                                  <dt className="text-[11px] text-muted">{labels[key] || key}</dt>
                                  <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-content">
                                    {value === null ? "unscored" : `${Math.round(value * 1000) / 10}%`}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">No evaluation report matches this configuration.</p>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
