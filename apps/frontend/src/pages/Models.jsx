import { useEffect, useState } from "react";
import { Activity, Cpu, Upload } from "lucide-react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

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
