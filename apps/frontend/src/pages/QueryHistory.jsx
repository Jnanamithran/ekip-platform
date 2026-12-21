import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { apiFetch, getAccessToken } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

export default function QueryHistory() {
  const [entries, setEntries] = useState([]);
  const [feedback, setFeedback] = useState("any");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (feedback !== "any") params.set("feedback", feedback);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (q.trim()) params.set("q", q.trim());
    try {
      const data = await apiFetch("/admin/query-history?" + params.toString());
      setEntries(data.entries || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [feedback, from, to, q]);

  useEffect(() => {
    const timer = setTimeout(load, 150);
    return () => clearTimeout(timer);
  }, [load]);

  async function exportFile(format) {
    setError("");
    try {
      const params = new URLSearchParams({ format });
      if (feedback !== "any") params.set("feedback", feedback);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (q.trim()) params.set("q", q.trim());
      const token = getAccessToken?.() || localStorage.getItem("accessToken") || "";
      const res = await fetch(`${API_BASE}/admin/query-history/export?${params}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ekip-query-history.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Select id="qh-feedback" label="Feedback Type" value={feedback} onChange={(e) => setFeedback(e.target.value)}>
              <option value="any">Any</option>
              <option value="positive">Positive (Thumbs Up)</option>
              <option value="negative">Negative (Thumbs Down)</option>
              <option value="none">No Feedback</option>
            </Select>
            <Input id="qh-from" label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input id="qh-to" label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Input id="qh-search" label="Search text" placeholder="Filter messages..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => exportFile("csv")}>
              <Download className="size-3.5" aria-hidden="true" /> Export CSV
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => exportFile("json")}>
              Export JSON
            </Button>
          </div>
        </div>
      </Card>

      {error && <StatusBanner tone="error" message={error} onDismiss={() => setError("")} />}

      <Card className="overflow-x-auto">
        {loading ? (
          <p className="p-6 text-sm text-muted" role="status">Loading query history...</p>
        ) : entries.length === 0 ? (
          <p className="p-6 text-sm text-muted">No queries match the selected filters.</p>
        ) : (
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">User Message</th>
                <th className="px-4 py-3 font-medium">AI Response</th>
                <th className="px-4 py-3 font-medium">Feedback</th>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Mode</th>
                <th className="px-4 py-3 font-medium">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {entries.map((row) => (
                <tr key={row.id} className="align-top">
                  <td className="max-w-xs px-4 py-3 text-content break-words">{row.question}</td>
                  <td className="max-w-md px-4 py-3 text-xs text-secondary line-clamp-4 break-words">{row.answer}</td>
                  <td className="px-4 py-3">
                    {row.rating === "up" ? (
                      <Badge tone="success">Up</Badge>
                    ) : row.rating === "down" ? (
                      <Badge tone="danger">Down</Badge>
                    ) : (
                      <Badge tone="neutral">N/A</Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-secondary">{row.user_email}</td>
                  <td className="px-4 py-3 text-xs font-mono text-muted">{row.mode}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs font-mono text-muted">
                    {new Date(row.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
