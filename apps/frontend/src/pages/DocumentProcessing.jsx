import { useEffect, useState } from "react";
import { apiFetch } from "../lib/apiClient";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Checkbox from "../components/ui/Checkbox";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function DocumentProcessing() {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    apiFetch("/admin/document-processing")
      .then((d) => setForm(d.config))
      .catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch("/admin/document-processing", {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          child_chunk_words: Number(form.child_chunk_words),
          chunk_overlap_words: Number(form.chunk_overlap_words),
          ocr_char_threshold: Number(form.ocr_char_threshold),
          scanned_page_ratio_threshold: Number(form.scanned_page_ratio_threshold),
        }),
      });
      setForm(res.config);
      setNotice("Document processing defaults saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!form) return error ? <StatusBanner tone="error" message={error} /> : <p className="text-sm text-muted">Loading document processing settings...</p>;

  return (
    <Card className="p-5">
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select id="dp-strategy" label="Chunking strategy" value={form.chunking_strategy} onChange={(e) => setForm({ ...form, chunking_strategy: e.target.value })}>
            <option value="structure">Structure-aware (sections &amp; tables)</option>
            <option value="sliding">Sliding window (baseline)</option>
          </Select>
          <Input id="dp-size" label="Child chunk words" type="number" min={40} max={500} value={form.child_chunk_words} onChange={(e) => setForm({ ...form, child_chunk_words: e.target.value })} />
          <Input id="dp-overlap" label="Chunk overlap words" type="number" min={0} max={200} value={form.chunk_overlap_words} onChange={(e) => setForm({ ...form, chunk_overlap_words: e.target.value })} />
          <Input id="dp-ocr" label="OCR char threshold per page" type="number" min={0} max={500} value={form.ocr_char_threshold} onChange={(e) => setForm({ ...form, ocr_char_threshold: e.target.value })} />
          <Input id="dp-ratio" label="Scanned page routing ratio (0–1)" type="number" step="0.05" min={0} max={1} value={form.scanned_page_ratio_threshold} onChange={(e) => setForm({ ...form, scanned_page_ratio_threshold: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-6 pt-1">
          <Checkbox id="dp-parent" label="Enable parent context expansion" checked={Boolean(form.parent_context_enabled)} onChange={(e) => setForm({ ...form, parent_context_enabled: e.target.checked })} />
          <Checkbox id="dp-ctx" label="Enable contextual retrieval lines" checked={Boolean(form.contextual_retrieval_enabled)} onChange={(e) => setForm({ ...form, contextual_retrieval_enabled: e.target.checked })} />
          <Checkbox id="dp-vis" label="Enable ColPali visual page routing" checked={Boolean(form.visual_enabled)} onChange={(e) => setForm({ ...form, visual_enabled: e.target.checked })} />
        </div>
        {error && <StatusBanner tone="error" message={error} />}
        {notice && <StatusBanner tone="success" message={notice} />}
        <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Processing Defaults"}</Button>
      </form>
    </Card>
  );
}
