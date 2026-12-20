import { useCallback, useEffect, useMemo, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import ExtractionTable from "../components/documents/ExtractionTable";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import PageTransition from "../components/motion/PageTransition";
import { compareDocuments, getDocumentsPage } from "../lib/apiClient";

const sections = [
  ["shared_points", "Shared points"],
  ["differences", "Differences"],
  ["conflicting_claims", "Conflicting claims"],
  ["review_pairs", "Relevant passages to review"],
];

export default function CompareFiles() {
  const [documents, setDocuments] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [leftId, setLeftId] = useState("");
  const [rightId, setRightId] = useState("");
  const [query, setQuery] = useState(
    "What changed between these documents? Compare shared points, dates, amounts, commitments, and conflicting claims."
  );
  const [comparison, setComparison] = useState(null);
  const [loading, setLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState("");

  const loadDocuments = useCallback(async (nextCursor = null) => {
    setError("");
    setLoading(true);
    try {
      const result = await getDocumentsPage(nextCursor, { status: "Indexed", limit: 100 });
      setDocuments((current) => (nextCursor ? [...current, ...result.documents] : result.documents));
      setCursor(result.nextCursor || null);
      setLeftId((current) => current || result.documents[0]?.id || "");
      setRightId(
        (current) =>
          current || result.documents.find(({ id }) => id !== result.documents[0]?.id)?.id || ""
      );
    } catch (err) {
      setError(err.message || "Could not load accessible documents.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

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
    [comparison]
  );
  const comparisonCount = comparison
    ? sections.filter(([key]) => key !== "review_pairs")
        .reduce((count, [key]) => count + comparison[key].length, 0)
    : 0;

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Compare</h1>
        <p className="text-sm text-secondary">
          Compare two accessible, indexed document editions. Both documents are rechecked before results return.
        </p>
      </div>

      {error && (
        <StatusBanner
          tone="error"
          message={error}
          onRetry={() => loadDocuments()}
          onDismiss={() => setError("")}
        />
      )}

      <Card className="p-5">
        <form className="flex flex-col gap-4" onSubmit={runComparison}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="First document"
              value={leftId}
              onChange={(event) => setLeftId(event.target.value)}
              disabled={loading || comparing}
            >
              {documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {document.filename} · edition {document.version_number}
                </option>
              ))}
            </Select>
            <Select
              label="Second document"
              value={rightId}
              onChange={(event) => setRightId(event.target.value)}
              disabled={loading || comparing}
            >
              {documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {document.filename} · edition {document.version_number}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
            Comparison focus
            <textarea
              className="form-control min-h-20 resize-y"
              rows={2}
              maxLength={2000}
              required
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              disabled={
                loading ||
                comparing ||
                documents.length < 2 ||
                !leftId ||
                !rightId ||
                leftId === rightId ||
                !query.trim()
              }
            >
              <GitCompareArrows className="size-4" strokeWidth={1.75} aria-hidden="true" />
              {comparing ? "Comparing…" : "Compare"}
            </Button>
            {cursor && (
              <Button
                type="button"
                variant="secondary"
                disabled={loading || comparing}
                onClick={() => loadDocuments(cursor)}
              >
                Load more documents
              </Button>
            )}
            {loading && (
              <span role="status" className="text-xs text-muted">
                Loading documents…
              </span>
            )}
          </div>
        </form>
      </Card>

      <ExtractionTable documents={documents} />

      {comparison && (
        <>
          {comparisonCount === 0 && (
            <StatusBanner
              tone="warning"
              title="No evidence-backed comparison was found"
              message={comparison.review_pairs?.length
                ? "Here are the most relevant passages from both documents. Review them side by side; no comparison claim could be verified."
                : "Try a more specific focus, such as changes in dates, figures, commitments, or forecasts."}
            />
          )}
          {sections.map(([key, title]) => (
            <section key={key} className="page-stack">
              <h2 className="text-base font-semibold text-content">{title}</h2>
              {comparison[key].length ? (
                comparison[key].map((pair, index) => {
                  const left = sourceByNumber.get(pair.left_source);
                  const right = sourceByNumber.get(pair.right_source);
                  return (
                    <Card key={`${key}-${index}`} className="grid gap-4 p-5 sm:grid-cols-2">
                      {[
                        [left, pair.left_quote],
                        [right, pair.right_quote],
                      ].map(([source, quote], sideIdx) => (
                        <blockquote
                          key={`${source?.document_id ?? sideIdx}-${source?.page ?? sideIdx}`}
                          className={`min-w-0 border-l-2 pl-3.5 ${
                            key === "conflicting_claims" ? "border-warning" : "border-accent"
                          }`}
                        >
                          <p className="font-mono text-[11px] text-muted">
                            {source?.filename} · p.{source?.page}
                          </p>
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-content">
                            &ldquo;{quote}&rdquo;
                          </p>
                        </blockquote>
                      ))}
                    </Card>
                  );
                })
              ) : (
                <p className="text-sm text-muted">No evidence-backed pairs in this category.</p>
              )}
            </section>
          ))}
          <p className="text-xs text-muted">
            Each comparison point quotes both sources. Open documents to verify the cited text.
          </p>
        </>
      )}
    </PageTransition>
  );
}
