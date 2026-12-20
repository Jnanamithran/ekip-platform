import { useEffect, useState } from "react";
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
      .then((data) => { if (!controller.signal.aborted) install(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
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
    action(() => apiFetch("/models/selection", {
      method: "PUT", body: JSON.stringify({ model: selection || null }),
    }));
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

  return (
    <div className="space-y-4">
      {error && <StatusBanner tone="error" message={error} />}
      {!report && !error && <p className="text-sm text-muted" role="status">Loading installed models</p>}
      {report && (
        <>
          <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
            <Select id="workspace-ask-model" label="Workspace document Ask model" value={selection}
              disabled={pending} onChange={(event) => setSelection(event.target.value)}>
              <option value="">Service default ({report.default_model})</option>
              {report.selected_model && !report.models.some(({ name, approved }) => name === report.selected_model && approved) && (
                <option value={report.selected_model} disabled>{report.selected_model} (unavailable)</option>
              )}
              {report.models.filter(({ approved }) => approved).map(({ name }) => <option key={name}>{name}</option>)}
            </Select>
            <Button disabled={pending || selection === (report.selected_model || "")} type="submit">Save model</Button>
          </form>
          <label className="flex max-w-sm flex-col gap-1 text-sm text-content">
            Import live evaluation metrics
            <input type="file" className="text-sm text-secondary" accept=".json,application/json"
              disabled={pending} onChange={importEvaluation} />
          </label>
          {report.models.map((model) => (
            <Card className="space-y-2 p-4 text-sm" key={model.name}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-content">{model.name}</h2>
                <Badge tone={model.approved ? "success" : "neutral"}>{model.approved ? "Approved" : "Installed"}</Badge>
                {model.name === (report.selected_model || report.default_model) && <Badge tone="neutral">Selected</Badge>}
              </div>
              <p className="break-all font-mono text-xs text-muted">Revision {model.config.model_digest}</p>
              <details className="text-xs text-secondary">
                <summary className="cursor-pointer">Generation and retrieval configuration</summary>
                <p className="mt-1">{model.config.num_ctx} context tokens, up to {model.config.num_predict} output tokens</p>
                <p>Temperature {model.config.temperature} | Thinking {model.config.thinking ? "on" : "off"}</p>
                <p>Encoder {model.config.embedding}</p>
                <p>Reranker {model.config.reranker}</p>
              </details>
              <p className="text-secondary">
                {model.latency ? model.latency.mean_ms + " ms mean over " + model.latency.sample_count + " Ask requests in 30 days"
                  : "No measured Ask requests for this revision and configuration."}
              </p>
              {model.evaluations.length ? (
                <ul className="space-y-2">
                  {model.evaluations.map((report) => (
                    <li key={report.fixture_sha} className="space-y-1 rounded-md border border-line p-2 text-secondary">
                      <p className="text-xs font-medium">Imported evaluation | Fixture {report.fixture_sha.slice(0, 12)}</p>
                      {Object.entries(report.scores).map(([key, value]) => (
                        <p key={key}>{labels[key]} {value === null ? "unscored" : Math.round(value * 1000) / 10 + "%"}</p>
                      ))}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-secondary">No evaluation report matches this configuration.</p>}
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
