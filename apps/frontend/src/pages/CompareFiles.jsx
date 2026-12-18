import { useEffect, useMemo, useState } from "react";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import PageTransition from "../components/motion/PageTransition";
import { compareDocuments, getDocumentsPage } from "../lib/apiClient";

const sections = [
  ["shared_points", "Shared points"],
  ["differences", "Differences"],
  ["conflicting_claims", "Conflicting claims"],
];

export default function CompareFiles() {
  const [documents, setDocuments] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [leftId, setLeftId] = useState("");
  const [rightId, setRightId] = useState("");
  const [query, setQuery] = useState("Compare the key points and conflicting claims.");
  const [comparison, setComparison] = useState(null);
  const [loading, setLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState("");

  async function loadDocuments(nextCursor = null) {
    setError("");
    try {
      const result = await getDocumentsPage(nextCursor, { status: "Indexed", limit: 100 });
      setDocuments((current) => nextCursor ? [...current, ...result.documents] : result.documents);
      setCursor(result.next_cursor || null);
      setLeftId((current) => current || result.documents[0]?.id || "");
      setRightId((current) => current || result.documents.find(({ id }) => id !== result.documents[0]?.id)?.id || "");
    } catch (err) {
      setError(err.message || "Could not load accessible documents.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadDocuments(); }, []);

  async function runComparison(event) {
    event.preventDefault();
    if (!leftId || !rightId || leftId === rightId || comparing) return;
    setComparing(true);
    setError("");
    setComparison(null);
    try {
      setComparison(await compareDocuments([leftId, rightId], query.trim()));
    } catch (err) {
      setError(err.message || "Could not compare these documents.");
    } finally {
      setComparing(false);
    }
  }

  const sourceByNumber = useMemo(
    () => new Map((comparison?.sources || []).map((source) => [source.source_num, source])),
    [comparison],
  );

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Compare documents</h1>
        <p className="text-sm text-muted">Compare two accessible, indexed document editions. Both documents are rechecked before results return.</p>
      </div>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      <Card className="p-5">
        <form className="flex flex-col gap-4" onSubmit={runComparison}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm text-muted">First document
              <select className="form-control" value={leftId} onChange={(event) => setLeftId(event.target.value)} disabled={loading || comparing}>
                {documents.map((document) => <option key={document.id} value={document.id}>{document.filename} · edition {document.version_number}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm text-muted">Second document
              <select className="form-control" value={rightId} onChange={(event) => setRightId(event.target.value)} disabled={loading || comparing}>
                {documents.map((document) => <option key={document.id} value={document.id}>{document.filename} · edition {document.version_number}</option>)}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm text-muted">Comparison focus
            <textarea className="form-control" rows={2} maxLength={2000} required value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={loading || comparing || documents.length < 2 || !leftId || !rightId || leftId === rightId || !query.trim()}>
              {comparing ? "Comparing…" : "Compare"}
            </Button>
            {cursor && <Button type="button" variant="secondary" disabled={loading || comparing} onClick={() => loadDocuments(cursor)}>Load more documents</Button>}
            {loading && <span role="status" className="text-sm text-muted">Loading documents.</span>}
          </div>
        </form>
      </Card>
      {comparison && (
        <>
          {sections.map(([key, title]) => (
            <section key={key} className="page-stack">
              <h2 className="text-lg font-semibold text-content">{title}</h2>
              {comparison[key].length ? comparison[key].map((pair, index) => {
                const left = sourceByNumber.get(pair.left_source);
                const right = sourceByNumber.get(pair.right_source);
                return (
                  <Card key={`${key}-${index}`} className="grid gap-4 p-5 sm:grid-cols-2">
                    {[ [left, pair.left_quote], [right, pair.right_quote] ].map(([source, quote]) => (
                      <blockquote key={`${source?.document_id}-${source?.page}`} className="min-w-0 border-l-2 border-accent pl-3">
                        <p className="text-xs font-medium text-muted">{source?.filename} · page {source?.page}</p>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-content">“{quote}”</p>
                      </blockquote>
                    ))}
                  </Card>
                );
              }) : <p className="text-sm text-muted">No supported comparison found.</p>}
            </section>
          ))}
          <p className="text-xs text-muted">Each comparison point quotes both sources. Open documents to verify the cited text.</p>
        </>
      )}
    </PageTransition>
  );
}
