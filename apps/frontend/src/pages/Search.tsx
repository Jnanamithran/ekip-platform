import type { Answer, Citation, PdfPreviewTarget, TextPreview } from "../components/citations/citationTypes";
import FadeIn from "../components/motion/FadeIn";
import PageTransition from "../components/motion/PageTransition";
import { useEffect, useRef, useState } from "react";
import { askQuestion, clearAnswerHistory, getAnswerHistory, getAskProgress } from "../lib/apiClient";
import AnswerResult from "../components/citations/AnswerResult";
import TextPreviewModal from "../components/citations/TextPreviewModal";
import PageImagePreview from "../components/citations/PageImagePreview";
import PdfPreview from "../components/documents/PdfPreview";
import Button from "../components/ui/Button";

interface HistoryEntry {
  id?: string;
  query: string;
  created_at?: string;
  result: Answer;
}

export default function Search() {
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>([]); // [{ query, result }]
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [currentQuestion, setCurrentQuestion] = useState("");
  const [processingStage, setProcessingStage] = useState("");
  const [progressError, setProgressError] = useState("");
  const [preview, setPreview] = useState<PdfPreviewTarget | null>(null);
  const [textPreview, setTextPreview] = useState<TextPreview | null>(null);
  const [visualPreview, setVisualPreview] = useState<Citation | null>(null);
  const latestMessageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    getAnswerHistory()
      .then((result) => {
        if (active) setHistory(result.entries);
      })
      .catch((err) => {
        if (active) setHistoryError(err.message);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!historyLoading) {
      latestMessageRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [history.length, historyLoading, loading]);

  async function runQuery(q: string) {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setCurrentQuestion(trimmed);
    setProgressError("");
    setQuery("");
    const requestId = crypto.randomUUID();
    let polling = true;
    const pollProgress = async () => {
      while (polling) {
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        if (!polling) break;
        try {
          const progress = await getAskProgress(requestId);
          if (polling) {
            setProcessingStage(progress.stage);
            setProgressError("");
          }
        } catch (err) {
          if (polling) setProgressError(`Search status unavailable: ${(err as Error).message}`);
        }
      }
    };
    setProcessingStage("Starting your search");
    pollProgress();
    try {
      const result = await askQuestion(trimmed, requestId);
      setHistory((h) => [...h, { id: result.history_id || requestId, query: trimmed, result }]);
    } catch (err) {
      setHistory((h) => [...h, { query: trimmed, result: { error: (err as Error).message } }]);
    } finally {
      polling = false;
      setLoading(false);
      setCurrentQuestion("");
      setProcessingStage("");
    }
  }

  async function clearChat() {
    if (clearing || loading) return;
    if (
      !window.confirm(
        "Clear your saved question history? Every asked question and its answer will be removed and cannot be undone."
      )
    ) {
      return;
    }
    setClearing(true);
    setHistoryError("");
    try {
      await clearAnswerHistory();
      setHistory([]);
      setPreview(null);
      setTextPreview(null);
      setVisualPreview(null);
    } catch (err) {
      setHistoryError((err as Error).message);
    } finally {
      setClearing(false);
    }
  }

  return (
    <PageTransition className="page-stack min-h-full max-w-[46rem] pb-28">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Search</h1>
          <p className="text-sm text-muted">
            Ask a question across every connected document in your workspace.
          </p>
        </div>
        {history.length > 0 && !historyLoading ? (
          <Button
            type="button"
            variant="secondary"
            disabled={clearing || loading}
            onClick={clearChat}
          >
            {clearing ? "Clearing\u2026" : "Clear chat"}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-6">
        {historyLoading && <p role="status" className="text-sm text-muted">Loading question history.</p>}
        {historyError && <p role="alert" className="notice notice-error">{historyError}</p>}
        {history.map((entry) => (
          <FadeIn key={entry.id || `${entry.query}-${entry.created_at}`} className="flex min-w-0 flex-col gap-3">
            <p className="max-w-[85%] self-end rounded-lg border border-line bg-subtle px-4 py-3 text-sm font-medium wrap-anywhere text-content">{entry.query}</p>
            {entry.result?.error ? (
              <p className="notice notice-error">{entry.result.error}</p>
            ) : (
              <AnswerResult result={entry.result} onPreview={(documentId, filename, page) => {
                setPreview({ documentId, filename, page });
              }} onTextPreview={(filename, page, excerpt) => {
                setTextPreview({ filename, page, excerpt });
              }} onVisualPreview={(citation) => {
                setVisualPreview(citation);
              }} />
            )}
          </FadeIn>
        ))}

        {loading && (
          <FadeIn className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4" aria-live="polite">
            <p className="text-sm font-medium text-content">You asked: {currentQuestion}</p>
            <div className="flex items-center gap-2 text-sm text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
              <span>{processingStage || "Preparing to search your documents"}</span>
            </div>
            {progressError && <p role="status" className="text-xs text-muted">{progressError}</p>}
          </FadeIn>
        )}
        <div ref={latestMessageRef} aria-hidden="true" />
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 md:left-(--sidebar-width) lg:px-8">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runQuery(query);
          }}
          className="mx-auto flex max-w-[46rem] gap-2"
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask a question..."
            className="form-control flex-1"
          />
          <Button type="submit" disabled={loading}>
            {loading ? "Searching\u2026" : "Ask"}
          </Button>
        </form>
      </div>
      {preview && (
        <PdfPreview
          documentId={preview.documentId}
          filename={preview.filename}
          page={preview.page}
          onClose={() => setPreview(null)}
        />
      )}
      {textPreview && (
        <TextPreviewModal
          filename={textPreview.filename}
          page={textPreview.page}
          excerpt={textPreview.excerpt}
          onClose={() => setTextPreview(null)}
        />
      )}
      {visualPreview && (
        <PageImagePreview
          citation={visualPreview}
          onClose={() => setVisualPreview(null)}
        />
      )}
    </PageTransition>
  );
}
