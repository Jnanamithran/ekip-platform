import Card from "../ui/Card";
import Button from "../ui/Button";
import CitationTab from "./CitationTab";
import { useState } from "react";
import { rateAnswer, submitEvaluationFeedback } from "../../lib/apiClient";

export default function AnswerResult({ result, historyId, rating, onAskSuggestion, onPreview, onTextPreview, onVisualPreview }) {
  const { answer, sources = [] } = result;
  const [showFeedback, setShowFeedback] = useState(false);
  const [reason, setReason] = useState("incorrect");
  const [correction, setCorrection] = useState("");
  const [consent, setConsent] = useState(false);
  const [feedbackState, setFeedbackState] = useState("");
  const [feedbackError, setFeedbackError] = useState("");
  const [ratingState, setRatingState] = useState(rating || "");
  const [ratingBusy, setRatingBusy] = useState(false);

  async function rate(value) {
    setFeedbackError("");
    if (ratingBusy) return;
    setRatingBusy(true);
    try {
      await rateAnswer(historyId, value);
      setRatingState(value);
      if (value === "down") setShowFeedback(true);
    } catch (err) {
      setFeedbackError(err.message);
    } finally {
      setRatingBusy(false);
    }
  }

  async function sendFeedback(event) {
    event.preventDefault();
    setFeedbackError("");
    try {
      await submitEvaluationFeedback(historyId, { reason, correction, consent });
      setFeedbackState("Feedback sent for workspace review.");
      setShowFeedback(false);
    } catch (err) {
      setFeedbackError(err.message);
    }
  }

  return (
    <Card className="p-4 sm:p-6">
      {result.claim_status && (
        <p className="mb-3 text-sm font-semibold text-content" role="status">
          Claim status: {result.claim_status === "not_found" ? "Not found" : result.claim_status[0].toUpperCase() + result.claim_status.slice(1)}
          {result.conflict ? " · Accessible sources disagree" : ""}
        </p>
      )}
      <p className="max-w-[68ch] text-base leading-relaxed whitespace-pre-line wrap-anywhere text-content">
        {answer?.split(/(\[SOURCE \d+\])/g).map((part, index) =>
          index % 2 === 0 ? part : (
            <span className="source-label" key={index}>{part}</span>
          )
        )}
      </p>

      {result.unsupported_sentences?.length > 0 && (
        <div className="mt-3 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-content" role="status">
          <p className="font-semibold">Some statements lack full citation support.</p>
          <ul className="mt-1 list-disc pl-5">
            {result.unsupported_sentences.map((sentence, index) => (
              <li key={`${index}-${sentence}`}>{sentence}</li>
            ))}
          </ul>
        </div>
      )}

      {result.sql && (
        <details className="mt-3 min-w-0 rounded border border-line text-sm text-content">
          <summary className="cursor-pointer px-3 py-2 font-medium">Advanced: View executed SQL</summary>
          <p className="border-t border-line px-3 py-2 text-xs text-muted">
            This validated query includes automatic organization and workspace filters. Parameter values are bound separately.
          </p>
          <pre className="overflow-x-auto border-t border-line p-3" aria-label="SQL query">
            <code>{result.sql}</code>
          </pre>
        </details>
      )}

      {result.answer_summary && (
        <p className="mt-3 text-xs text-muted" aria-label="Answer basis">
          {result.answer_summary}
        </p>
      )}

      {historyId && !result.sql && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="flex items-center gap-3" aria-label="Rate this answer">
            <button type="button" aria-label="Helpful answer" aria-pressed={ratingState === "up"}
              className="text-sm text-muted underline" disabled={ratingBusy} onClick={() => rate("up")}>Thumbs up</button>
            <button type="button" aria-label="Unhelpful answer" aria-pressed={ratingState === "down"}
              className="text-sm text-muted underline" disabled={ratingBusy} onClick={() => rate("down")}>Thumbs down</button>
          </div>
          {ratingState === "up" && <p role="status" className="mt-2 text-xs text-muted">Thanks for your feedback.</p>}
          {feedbackState ? <p role="status" className="text-sm text-muted">{feedbackState}</p> : (
            <>
              {ratingState === "down" && <button type="button" className="mt-2 text-xs text-muted underline" onClick={() => setShowFeedback((open) => !open)}>
                {showFeedback ? "Close feedback" : "Add a reason or correction"}
              </button>}
              {showFeedback && (
                <form className="mt-3 flex max-w-xl flex-col gap-3" onSubmit={sendFeedback}>
                  <label className="flex flex-col gap-1 text-sm text-content">
                    Reason
                    <select className="form-control" value={reason} onChange={(event) => setReason(event.target.value)}>
                      <option value="incorrect">Incorrect</option>
                      <option value="incomplete">Incomplete</option>
                      <option value="unsupported">Unsupported by sources</option>
                      <option value="citation">Citation problem</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-content">
                    Suggested correction (optional)
                    <textarea className="form-control" rows={3} maxLength={2000} value={correction} onChange={(event) => setCorrection(event.target.value)} />
                  </label>
                  <label className="flex items-start gap-2 text-sm text-muted">
                    <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                    <span>Share this reason and correction with workspace managers for evaluation review. The original question, answer, and sources are not shared.</span>
                  </label>
                  {feedbackError && <p role="alert" className="notice notice-error">{feedbackError}</p>}
                  <Button type="submit" variant="secondary" className="w-fit" disabled={!consent}>Send for review</Button>
                </form>
              )}
            </>
          )}
        </div>
      )}

      {onAskSuggestion && result.has_answer && sources.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2" aria-label="Suggested follow-up questions">
          {[...new Set(sources.map((source) => source.filename).filter(Boolean))].slice(0, 3).map((filename) => (
            <button key={filename} type="button" className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-content"
              onClick={() => onAskSuggestion(`What other relevant details are in ${filename.slice(0, 100)}?`)}>
              Explore {filename.slice(0, 48)}
            </button>
          ))}
        </div>
      )}

      {sources.length > 0 && (
        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
          <span className="text-xs font-semibold text-muted">
            Sources
          </span>
          {sources.map((source, i) => (
            <CitationTab
              key={source.id}
              source={source}
              index={source.source_num ?? i + 1}
              onPreview={onPreview}
              onTextPreview={onTextPreview}
              onVisualPreview={onVisualPreview}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
