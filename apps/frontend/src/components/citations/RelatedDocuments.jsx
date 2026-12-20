import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/apiClient";
import DocumentPreview from "../documents/DocumentPreview";

export default function RelatedDocuments({ documentId }) {
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/ai/documents/" + encodeURIComponent(documentId) + "/related", { signal: controller.signal })
      .then(({ documents }) => setResult({ documentId, documents }))
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ documentId, error: error.message });
      });
    return () => controller.abort();
  }, [documentId]);

  const current = result?.documentId === documentId ? result : null;
  return (
    <section className="rounded-xl border border-line bg-surface p-3.5">
      <h3 className="text-xs font-semibold text-content">Related documents</h3>
      {!current && <p className="mt-2 text-xs text-muted">Loading related documents?</p>}
      {current?.error && <p role="status" className="mt-2 text-xs text-secondary">{current.error}</p>}
      {current?.documents?.length === 0 && <p className="mt-2 text-xs text-muted">No related documents found.</p>}
      {current?.documents?.length > 0 && (
        <ul className="mt-2 space-y-1">
          {current.documents.map((doc) => (
            <li key={doc.id}>
              <button type="button" className="text-left text-xs text-accent hover:underline" onClick={() => setSelected(doc)}>
                {doc.filename}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <DocumentPreview documentId={selected.id} filename={selected.filename} fileType={selected.file_type}
          onClose={() => setSelected(null)} />
      )}
    </section>
  );
}
