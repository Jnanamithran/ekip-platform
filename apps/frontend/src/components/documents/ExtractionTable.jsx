import { useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import Button from "../ui/Button";
import Card from "../ui/Card";
import DocumentPreview from "./DocumentPreview";

export default function ExtractionTable({ documents }) {
  const [ids, setIds] = useState([]);
  const [input, setInput] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const fields = input.split("\n").map((field) => field.trim()).filter(Boolean);
  const byId = new Map(documents.map((doc) => [doc.id, doc]));

  async function extract(event) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    setError("");
    try {
      const data = await apiFetch("/ai/extract-table", {
        method: "POST", body: JSON.stringify({ document_ids: ids, fields }),
      });
      setResult({ fields, rows: data.rows });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold text-content">Extract fields into a table</h2>
      <form onSubmit={extract} className="mt-3 space-y-3">
        <fieldset disabled={busy} className="max-h-36 overflow-y-auto rounded border border-line p-2">
          <legend className="text-xs text-secondary">Choose two to six documents</legend>
          {documents.map((doc) => (
            <label key={doc.id} className="flex gap-2 p-1 text-xs">
              <input type="checkbox" checked={ids.includes(doc.id)} disabled={!ids.includes(doc.id) && ids.length === 6}
                onChange={(event) => setIds(event.target.checked ? [...ids, doc.id] : ids.filter((id) => id !== doc.id))} />
              {doc.filename}
            </label>
          ))}
        </fieldset>
        <label className="block text-xs text-secondary">
          Fields, one per line
          <textarea className="form-control mt-1" maxLength={486} value={input} disabled={busy}
            onChange={(event) => setInput(event.target.value)} placeholder={"Monthly stipend\nEffective date"} />
        </label>
        <Button type="submit" disabled={busy || ids.length < 2 || fields.length < 1 || fields.length > 6}>
          {busy ? "Extracting?" : "Extract fields"}
        </Button>
      </form>
      {error && <p className="mt-3 text-xs text-danger" role="alert">{error}</p>}
      {result && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr><th scope="col" className="p-2">Document</th>
              {result.fields.map((field) => <th scope="col" className="p-2" key={field}>{field}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {result.rows.map((row) => (
                <tr key={row.document_id}>
                  <th scope="row" className="p-2 font-medium">{byId.get(row.document_id)?.filename}</th>
                  {result.fields.map((field, index) => {
                    const cell = row.cells[index];
                    return (
                      <td key={field} className="p-2 align-top">
                        {cell ? (
                          <>
                            <div>{cell.value}</div>
                            <button type="button" className="mt-1 text-accent hover:underline" onClick={() => setPreview(byId.get(row.document_id))}>
                              {cell.source.sheet_name ? cell.source.sheet_name + " ? " : ""}
                              {cell.source.cell_range || "Location " + cell.source.page}
                            </button>
                          </>
                        ) : <span className="text-muted">Insufficient evidence</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preview && <DocumentPreview documentId={preview.id} filename={preview.filename} fileType={preview.file_type}
        onClose={() => setPreview(null)} />}
    </Card>
  );
}
