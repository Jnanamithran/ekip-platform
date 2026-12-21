import { useEffect, useState } from "react";
import { apiFetch, getDocumentsPage } from "../lib/apiClient";
import ResultsTable from "../components/results/ResultsTable";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

const initialSql = "SELECT * FROM records LIMIT 25";

function SheetQuery({ document }) {
  const path = "/ai/documents/" + encodeURIComponent(document.id) + "/spreadsheet-query";
  const [schema, setSchema] = useState(null);
  const [result, setResult] = useState(null);
  const [sql, setSql] = useState(initialSql);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  async function loadSheet(sheet, signal) {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await apiFetch(path, { method: "POST", body: JSON.stringify({ sheet }), signal });
      if (!signal?.aborted) setSchema(data);
    } catch (failure) {
      if (!signal?.aborted) setError(failure.message);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    loadSheet(undefined, controller.signal);
    return () => controller.abort();
  }, [path]);

  async function run(event) {
    event.preventDefault();
    if (!schema || !sql.trim()) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      setResult(await apiFetch(path, {
        method: "POST",
        body: JSON.stringify({ sheet: schema.sheet, sql, version_number: schema.version_number }),
      }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <StatusBanner tone="error" message={error} onRetry={() => loadSheet(schema?.sheet)} />}
      {busy && <p role="status" className="text-sm text-muted">Reading spreadsheet…</p>}
      {schema && <Card className="p-4">
        <form onSubmit={run} className="space-y-3">
          <Select label="Worksheet" id="spreadsheet-sheet" value={schema.sheet} disabled={busy}
            onChange={(event) => loadSheet(event.target.value)}>
            {schema.sheets.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
          </Select>
          <details className="text-sm">
            <summary className="cursor-pointer text-secondary">Columns in records</summary>
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto">
              <li><code>_row</code> · Original spreadsheet row</li>
              {schema.fields.map(({ name, header, column }) => (
                <li key={name} className="break-all"><code>{name}</code> · {column}{header ? " · " + header : ""}</li>
              ))}
            </ul>
          </details>
          <label className="block text-sm">SQL
            <textarea className="form-control mt-1 w-full font-mono" rows={4} value={sql}
              maxLength={4000} onChange={(event) => setSql(event.target.value)} required />
          </label>
          <Button type="submit" disabled={busy || !sql.trim()}>Run query</Button>
        </form>
      </Card>}
      {result && <Card className="space-y-3 p-4">
        <p className="break-words text-sm text-secondary">
          {document.filename} · {result.sheet} · Edition {result.version_number} · {result.rows.length} rows
        </p>
        {result.truncated && <StatusBanner tone="info" message="Showing the first 100 rows. Add a filter to narrow the result." />}
        {result.rows.length ? <ResultsTable columns={result.columns} rows={result.rows} /> : <p>No matching rows.</p>}
      </Card>}
    </div>
  );
}

export default function SpreadsheetQuery() {
  const [documents, setDocuments] = useState([]);
  const [id, setId] = useState("");
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadDocuments(next = null) {
    setLoading(true);
    setError("");
    try {
      const page = await getDocumentsPage(next, { status: "Indexed", limit: 100 });
      const available = page.documents.filter(({ file_type, preview_available }) =>
        preview_available && ["csv", "xlsx"].includes(file_type));
      setDocuments((current) => next ? [...current, ...available] : available);
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadDocuments(); }, []);

  const document = documents.find((item) => item.id === id);
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-5 sm:p-8">
      <div className="page-heading border-b border-line pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Spreadsheet Query</h1>
        <p className="text-sm text-secondary">Run read-only SQL on an indexed CSV or XLSX file up to 10 MiB.</p>
      </div>
      {error && <StatusBanner tone="error" message={error} onRetry={() => loadDocuments()} />}
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Select label="Spreadsheet" id="spreadsheet-document" value={id} disabled={loading}
              onChange={(event) => setId(event.target.value)}>
              <option value="">Select a document</option>
              {documents.map(({ id: documentId, filename, version_number }) =>
                <option key={documentId} value={documentId}>{filename} · edition {version_number}</option>)}
            </Select>
          </div>
          {cursor && <Button variant="secondary" onClick={() => loadDocuments(cursor)} disabled={loading}>Load more</Button>}
        </div>
      </Card>
      {loading && <p className="text-sm text-muted" role="status">Loading documents…</p>}
      {!loading && !error && !cursor && !documents.length && (
        <Card className="p-8 text-center text-sm text-muted">No indexed spreadsheets available.</Card>
      )}
      {document && <SheetQuery key={document.id} document={document} />}
    </main>
  );
}
