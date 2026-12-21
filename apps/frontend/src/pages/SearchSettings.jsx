import { useEffect, useState } from "react";
import { apiFetch } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function SearchSettings() {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    apiFetch("/admin/search-settings")
      .then((d) => setForm(d.settings))
      .catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch("/admin/search-settings", {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          top_k: Number(form.top_k),
          context_chunks: Number(form.context_chunks),
          rerank_min_score: Number(form.rerank_min_score),
          dense_weight: Number(form.dense_weight),
          bm25_weight: Number(form.bm25_weight),
          max_output_tokens: Number(form.max_output_tokens),
        }),
      });
      setForm(res.settings);
      setNotice("Search settings saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!form) {
    return error ? (
      <StatusBanner tone="error" message={error} />
    ) : (
      <p className="text-sm text-muted">Loading search settings...</p>
    );
  }

  return (
    <Card className="p-5">
      <form onSubmit={save} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            id="ss-mode"
            label="Default question mode"
            hint="Auto chooses between documents and databases for each question."
            value={form.default_mode}
            onChange={(e) => setForm({ ...form, default_mode: e.target.value })}
          >
            <option value="auto">Auto (recommended)</option>
            <option value="documents">Documents only</option>
            <option value="sql">Databases only</option>
          </Select>
          <Input
            id="ss-tokens"
            label="Max answer length (tokens)"
            hint="Caps how long each AI reply can be. Lower is faster on local GPUs."
            type="number"
            min={64}
            max={4096}
            value={form.max_output_tokens}
            onChange={(e) => setForm({ ...form, max_output_tokens: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-3 rounded-lg border border-line bg-rail/60 p-4 sm:flex-row sm:gap-6">
          <Checkbox
            id="ss-versioned"
            label="Prefer latest document editions"
            description="Skip older superseded versions when newer ones exist."
            checked={Boolean(form.versioned_search)}
            onChange={(e) => setForm({ ...form, versioned_search: e.target.checked })}
          />
          <Checkbox
            id="ss-cache"
            label="Cache repeated answers"
            description="Reuse safe, permission-checked answers for faster responses."
            checked={Boolean(form.semantic_cache_enabled)}
            onChange={(e) => setForm({ ...form, semantic_cache_enabled: e.target.checked })}
          />
        </div>

        <details className="rounded-lg border border-line bg-surface">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-content">
            Advanced retrieval tuning
          </summary>
          <div className="grid grid-cols-1 gap-4 border-t border-line p-4 sm:grid-cols-2 lg:grid-cols-3">
            <Input
              id="ss-topk"
              label="Passages to scan"
              hint="How many candidate matches are fetched before sorting."
              type="number"
              min={1}
              max={50}
              value={form.top_k}
              onChange={(e) => setForm({ ...form, top_k: e.target.value })}
            />
            <Input
              id="ss-ctx"
              label="Passages sent to AI"
              hint="How many top excerpts the model reads to write an answer."
              type="number"
              min={1}
              max={15}
              value={form.context_chunks}
              onChange={(e) => setForm({ ...form, context_chunks: e.target.value })}
            />
            <Input
              id="ss-rerank"
              label="Minimum relevance score"
              hint="Drop weak matches below this threshold (-6 is lenient)."
              type="number"
              step="0.1"
              min={-20}
              max={20}
              value={form.rerank_min_score}
              onChange={(e) => setForm({ ...form, rerank_min_score: e.target.value })}
            />
            <Input
              id="ss-dense"
              label="Meaning match weight"
              hint="Higher values favor conceptual similarity."
              type="number"
              step="0.1"
              min={0}
              max={10}
              value={form.dense_weight}
              onChange={(e) => setForm({ ...form, dense_weight: e.target.value })}
            />
            <Input
              id="ss-bm25"
              label="Exact keyword weight"
              hint="Higher values favor exact words, names, and codes."
              type="number"
              step="0.1"
              min={0}
              max={10}
              value={form.bm25_weight}
              onChange={(e) => setForm({ ...form, bm25_weight: e.target.value })}
            />
          </div>
        </details>

        {error && <StatusBanner tone="error" message={error} />}
        {notice && <StatusBanner tone="success" message={notice} />}
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save Search Settings"}
        </Button>
      </form>
    </Card>
  );
}
