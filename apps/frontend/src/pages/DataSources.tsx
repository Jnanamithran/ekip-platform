import { useEffect, useState, type FormEvent } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";

interface DataSource {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
}

const blank = { name: "", host: "", port: "5432", database: "", user: "", password: "" };
const fields = [
  { name: "name", label: "Name", type: "text" },
  { name: "host", label: "Host", type: "text" },
  { name: "port", label: "Port", type: "number" },
  { name: "database", label: "Database", type: "text" },
  { name: "user", label: "Database user", type: "text" },
  { name: "password", label: "Database password", type: "password" },
] as const;

export default function DataSources() {
  const [sources, setSources] = useState<DataSource[]>([]);
  const [form, setForm] = useState(blank);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [tests, setTests] = useState<Record<string, { pending?: boolean; error?: string; passed?: boolean }>>({});

  useEffect(() => {
    let active = true;
    apiFetch("/admin/data-sources")
      .then(({ data_sources }) => { if (active) setSources(data_sources); })
      .catch((error: Error) => { if (active) setLoadError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function addSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const { data_source } = await apiFetch("/admin/data-sources", {
        method: "POST",
        body: JSON.stringify({ ...form, port: Number(form.port) }),
      });
      setForm(blank);
      setSources((current) => [...current, data_source].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (error) {
      setSaveError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function testConnection(source: DataSource) {
    setTests((current) => ({ ...current, [source.id]: { pending: true } }));
    try {
      await apiFetch("/admin/data-sources/" + encodeURIComponent(source.id) + "/test-connection", {
        method: "POST",
      });
      setTests((current) => ({ ...current, [source.id]: { passed: true } }));
    } catch (error) {
      setTests((current) => ({ ...current, [source.id]: { error: (error as Error).message } }));
    }
  }

  return (
    <PageTransition className="page-stack max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight text-content">Data sources</h1>
      <Card className="p-4 sm:p-6">
        <h2 className="text-base font-semibold">Add a PostgreSQL data source</h2>
        <form onSubmit={addSource} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(({ name, label, type }) => (
              <label key={name} className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                {label}
                <input
                  className="form-control min-w-0"
                  type={type}
                  required
                  min={type === "number" ? 1 : undefined}
                  max={type === "number" ? 65535 : undefined}
                  autoComplete={type === "password" ? "new-password" : "off"}
                  value={form[name]}
                  onChange={(event) => setForm({ ...form, [name]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <Button type="submit" disabled={saving || loading}>{saving ? "Saving…" : "Add data source"}</Button>
          {saveError && <p role="alert" className="text-sm text-danger">{saveError}</p>}
        </form>
      </Card>
      <section aria-label="Saved data sources" className="space-y-3">
        {loading && <p role="status" className="text-sm text-muted">Loading data sources…</p>}
        {loadError && <p role="alert" className="text-sm text-danger">{loadError}</p>}
        {!loading && !loadError && !sources.length && <p className="text-sm text-muted">No data sources saved.</p>}
        {sources.map((source) => (
          <Card key={source.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <h2 className="font-medium wrap-anywhere">{source.name}</h2>
              <p className="text-sm text-muted wrap-anywhere">{source.host}:{source.port} · {source.database}</p>
              {tests[source.id]?.passed && <p role="status" className="text-sm text-success">Connection passed.</p>}
              {tests[source.id]?.error && <p role="alert" className="text-sm text-danger">{tests[source.id].error}</p>}
            </div>
            <Button type="button" variant="secondary" disabled={tests[source.id]?.pending} onClick={() => testConnection(source)}>
              {tests[source.id]?.pending ? "Testing…" : "Test connection"}
            </Button>
          </Card>
        ))}
      </section>
    </PageTransition>
  );
}
