import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import { useAuth } from "../../lib/AuthContext";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";

export default function ScopeFields({ value, onChange, date = false, documentsOnly = false, showDepartments = true }) {
  const { bootstrap } = useAuth();
  const [data, setData] = useState({ documents: [], departments: [] });
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => apiFetch("/api/me/knowledge?q=" + encodeURIComponent(search), {
      signal: controller.signal,
    }).then(setData).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }), search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);

  function option(key, id) {
    const stored = value[key] || [];
    return stored.includes(id) ? stored.filter((entry) => entry !== id) : [...stored, id].slice(0, 30);
  }

  function checks(label, key, choices) {
    return choices.length ? (
      <fieldset className="max-h-36 space-y-1 overflow-y-auto rounded border border-line p-2">
        <legend className="text-xs text-secondary">{label}</legend>
        {choices.map(({ id, name }) => (
          <label key={id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={(value[key] || []).includes(id)}
              onChange={() => onChange({ ...value, [key]: option(key, id) })} />
            <span className="min-w-0 break-words">{name}</span>
          </label>
        ))}
      </fieldset>
    ) : null;
  }

  return (
    <div className="space-y-2">
      {error && <StatusBanner tone="error" message={error} />}
      {!documentsOnly && showDepartments && checks("Departments", "departmentIds", data.departments)}
      {!documentsOnly && checks("Connectors", "connectorIds", bootstrap?.capabilities.activeConnectors || [])}
      <input type="search" className="form-control w-full" aria-label="Find an authorized document"
        placeholder="Find a document" value={search} onChange={(event) => setSearch(event.target.value)} />
      {checks("Documents and editions", "documentIds", data.documents.map((row) => ({
        id: row.id, name: row.filename + " · edition " + row.version_number,
      })))}
      {value.documentIds?.length > 0 && <p className="text-xs text-secondary">{value.documentIds.length} selected</p>}
      {date && <Select label="Edition date" value={value.asOf ? "historical" : "latest"} onChange={(event) =>
        onChange({ ...value, asOf: event.target.value === "historical" ? new Date().toISOString().slice(0, 10) : "" })}>
        <option value="latest">Current editions</option>
        <option value="historical">As of date</option>
      </Select>}
      {date && value.asOf && <label className="block text-sm">As of
        <input className="form-control ml-2" type="date" value={value.asOf} max={new Date().toISOString().slice(0, 10)}
          onChange={(event) => onChange({ ...value, asOf: event.target.value })} />
      </label>}
    </div>
  );
}
