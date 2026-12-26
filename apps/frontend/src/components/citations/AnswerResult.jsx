import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  RotateCcw,
  HelpCircle,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import Button from "../ui/Button";
import Badge from "../ui/Badge";
import Select from "../ui/Select";
import Checkbox from "../ui/Checkbox";
import StatusBanner from "../ui/StatusBanner";
import CitationTab from "./CitationTab";
import VerificationControl from "../documents/VerificationControl";
import { apiFetch, rateAnswer, submitEvaluationFeedback } from "../../lib/apiClient";
import { parseAnswerInline, parseAnswerMarkdown } from "../../lib/answerMarkdown";
import { extractChartFromAnswer, wantsChart } from "../../lib/documentChart";
import SqlChart from "../results/SqlChart";

const CLAIM_META = {
  supported: { label: "Claim supported", tone: "success", icon: CheckCircle2 },
  contradicted: { label: "Claim contradicted", tone: "warning", icon: AlertTriangle },
  not_found: { label: "Not found in documents", tone: "neutral", icon: HelpCircle },
};

export default function AnswerResult({
  result,
  question,
  historyId,
  rating,
  selectedSourceId,
  onAskSuggestion,
  onSelectSource,
  onPreview,
  onTextPreview,
  onVisualPreview,
  onRegenerate,
  showSteps = true,
}) {
  const { sources = [] } = result;
  const answer = !result.has_answer && /^NOT_FOUND[.!\s]*$/i.test(result.answer || "")
    ? "I couldn’t find enough information in the workspace documents I can access to answer that."
    : result.answer;
  const [showFeedback, setShowFeedback] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [reason, setReason] = useState("incorrect");
  const [correction, setCorrection] = useState("");
  const [consent, setConsent] = useState(false);
  const [feedbackState, setFeedbackState] = useState("");
  const [feedbackError, setFeedbackError] = useState("");
  const [ratingState, setRatingState] = useState(rating || "");
  const [ratingBusy, setRatingBusy] = useState(false);
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const [accessRequest, setAccessRequest] = useState("");
  const [accessPending, setAccessPending] = useState(false);
  const [accessError, setAccessError] = useState("");

  async function requestAccess() {
    setAccessPending(true);
    setAccessError("");
    try {
      const { state } = await apiFetch("/ai/access-requests", {
        method: "POST",
        body: JSON.stringify({ history_id: historyId }),
      });
      setAccessRequest(state);
    } catch (error) {
      setAccessError(error.message);
    } finally {
      setAccessPending(false);
    }
  }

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
      setFeedbackState("Feedback submitted for workspace review.");
      setShowFeedback(false);
    } catch (err) {
      setFeedbackError(err.message);
    }
  }

  function resolveSourceByNum(num) {
    return sources.find((s) => s.source_num === num) || (sources.every((s) => s.source_num == null) ? sources[num - 1] : null);
  }

  function renderInlineAnswer(text, keyPrefix) {
    return parseAnswerInline(text).map((part, index) => {
      const key = `${keyPrefix}-${index}`;
      if (part.type === "strong") return <strong key={key}>{part.text}</strong>;
      if (part.type === "em") return <em key={key}>{part.text}</em>;
      if (part.type === "code") {
        return <code key={key} className="rounded bg-rail px-1.5 py-0.5 font-mono text-[0.9em] text-content">{part.text}</code>;
      }
      if (part.type !== "citation") return part.text;

      const num = Number(part.text.match(/\d+/)?.[0]);
      const matched = resolveSourceByNum(num);
      if (!matched) {
        return <span className="source-label mx-0.5" key={key}>[{num}]</span>;
      }
      return (
        <button
          key={key}
          type="button"
          title={`Verify source ${num}: ${matched.filename}`}
          onClick={() => {
            if (onVisualPreview && matched.type === "visual") {
              onVisualPreview(matched);
            } else if (onPreview && matched.document_id) {
              onPreview(matched.document_id, matched.filename, matched.page, matched.version_number);
            } else if (onTextPreview && matched.excerpt) {
              onTextPreview(matched.filename, matched.page, matched.excerpt);
            } else if (onSelectSource) {
              onSelectSource(matched, num, sources);
            }
          }}
          className="source-label mx-0.5 cursor-pointer"
        >
          [{num}]
        </button>
      );
    });
  }

  function downloadAnswer(ext) {
    const content = ext === "md" && effectiveQuestion
      ? `# ${effectiveQuestion}\n\n${answer}`
      : answer;
    const blob = new Blob([content], { type: ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ekip-answer.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function copy() {
    try {
      const saved = await apiFetch("/ai/history/" + encodeURIComponent(historyId) + "/copy");
      await navigator.clipboard.writeText(saved.answer === "NOT_FOUND" ? answer : saved.answer || "");
      setCopyStatus("Copied.");
    } catch (error) {
      setCopyStatus(error.message);
    }
  }

  const claimInfo = result.claim_status ? CLAIM_META[result.claim_status] : null;
  const ClaimIcon = claimInfo?.icon;
  const effectiveQuestion = question || result.question || "";
  const documentChart = !result.sql && wantsChart(effectiveQuestion)
    ? extractChartFromAnswer(answer, effectiveQuestion)
    : null;

  if (result.model === "generating") {
    return (
      <article className="flex items-center gap-2 rounded-xl border border-line bg-surface p-4 text-sm text-secondary" role="status">
        <span className="size-3.5 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden="true" />
        <span>Generating answer…</span>
      </article>
    );
  }

  return (
    <article className={result.conflict || result.sql || result.has_answer === false
      ? "rounded-xl border border-line bg-surface p-4" : "px-2 py-3"}>
      {(result.latency_ms != null || (showSteps && result.steps?.length > 0)) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2 text-xs text-muted">
          {result.latency_ms != null && <span>Answered in {(result.latency_ms / 1000).toFixed(1)}s</span>}
          {showSteps && result.steps?.length > 0 && <details>
            <summary>{result.steps.length} steps</summary>
            <ol className="mt-1 list-decimal pl-4">{result.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          </details>}
        </div>
      )}
      {claimInfo && (
        <div className="mb-3 flex flex-wrap items-center gap-2" role="status">
          <Badge tone={claimInfo.tone}>
            {ClaimIcon && <ClaimIcon className="size-3" strokeWidth={1.75} aria-hidden="true" />}
            {claimInfo.label}
          </Badge>
          {result.conflict && (
            <Badge tone="warning">
              <AlertTriangle className="size-3" strokeWidth={1.75} aria-hidden="true" />
              Accessible sources disagree
            </Badge>
          )}
        </div>
      )}

      {result.interpreted_question && (
        <p role="status" className="text-xs text-muted">
          Interpreting your question as: <span className="text-secondary">{result.interpreted_question}</span>
        </p>
      )}

      {answer && (
        <div className="prose-response max-w-[68ch] space-y-2 wrap-anywhere text-content">
          {parseAnswerMarkdown(answer).map((block, blockIndex) => block.type === "heading" ? (
            <h3 className="pt-2 text-base font-semibold text-content" key={`heading-${blockIndex}`}>
              {renderInlineAnswer(block.text, `h-${blockIndex}`)}
            </h3>
          ) : block.type === "list" ? (
            <ul className="list-disc space-y-1 pl-5" key={`list-${blockIndex}`}>
              {block.items.map((item, itemIndex) => (
                <li key={`item-${itemIndex}`}>{renderInlineAnswer(item, `${blockIndex}-${itemIndex}`)}</li>
              ))}
            </ul>
          ) : (
            <p key={`paragraph-${blockIndex}`}>{renderInlineAnswer(block.text, `${blockIndex}`)}</p>
          ))}
        </div>
      )}

      {documentChart && (
        <div className="mt-4 max-w-[68ch]">
          <SqlChart chart={documentChart} />
        </div>
      )}

      {result.unsupported_sentences?.length > 0 && (
        <StatusBanner
          tone="warning"
          title="Some statements lack full citation support"
          className="mt-4"
        >
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-secondary">
            {result.unsupported_sentences.map((sentence, index) => (
              <li key={`${index}-${sentence}`}>{renderInlineAnswer(sentence, `warn-${index}`)}</li>
            ))}
          </ul>
        </StatusBanner>
      )}

      {result.sql && (
        <div className="mt-4 overflow-hidden rounded-lg border border-line bg-rail">
          <button
            type="button"
            onClick={() => setSqlExpanded((open) => !open)}
            aria-expanded={sqlExpanded}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-secondary hover:bg-subtle hover:text-content"
          >
            <span className="inline-flex items-center gap-1.5">
              <Code2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Executed SQL query
            </span>
            {sqlExpanded ? (
              <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
          {sqlExpanded && (
            <div className="border-t border-line">
              <p className="border-b border-line px-3 py-2 text-[11px] text-muted">
                Validated query with automatic organization and workspace scope filters.
              </p>
              <pre className="overflow-x-auto p-3 font-mono text-xs text-content" aria-label="SQL query">
                <code>{result.sql}</code>
              </pre>
            </div>
          )}
        </div>
      )}

      {answer && answer.length >= 1500 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-rail px-3 py-2 text-xs text-secondary">
          <span>This is a long answer — want to save it as a file?</span>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" variant="secondary" onClick={() => downloadAnswer("md")}>
              Download .md
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => downloadAnswer("txt")}>
              Download .txt
            </Button>
          </div>
        </div>
      )}

      {result.answer_summary && (
        <p className="mt-3 font-mono text-[11px] text-muted" aria-label="Answer basis">
          {result.answer_summary}
        </p>
      )}

      {result.web_sources?.length > 0 && (
        <details className="mt-4 text-sm">
          <summary>Web sources ({result.web_sources.length})</summary>
          <ul className="mt-2 space-y-2">
            {result.web_sources.map((source) => (
              <li key={source.url}>
                <a className="underline underline-offset-2" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                {source.excerpt && <p className="text-xs text-secondary">{source.excerpt}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {historyId && <Button size="sm" variant="ghost" onClick={copy}><Copy size={14} /> Copy</Button>}
        {onRegenerate && <Button size="sm" variant="ghost" onClick={onRegenerate}><RotateCcw size={14} /> Regenerate</Button>}
        {sources.length > 0 && <Button size="sm" variant="secondary" aria-expanded={showSources}
          onClick={() => setShowSources((value) => !value)}>Sources ({sources.length})</Button>}
        {copyStatus && <span role="status" className="text-xs text-muted">{copyStatus}</span>}
      </div>
      {showSources && sources.length > 0 && (
        <div className="mt-4 border-t border-line pt-3.5">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted">
            Sources ({sources.length})
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {sources.map((source, i) => {
              const num = source.source_num ?? i + 1;
              return (
                <CitationTab
                  key={source.id ?? num}
                  source={source}
                  index={num}
                  isSelected={Boolean(selectedSourceId && source.id === selectedSourceId)}
                  onSelect={
                    onSelectSource
                      ? (src, idx) => onSelectSource(src, idx, sources)
                      : undefined
                  }
                  onPreview={onPreview}
                  onTextPreview={onTextPreview}
                  onVisualPreview={onVisualPreview}
                />
              );
            })}
          </div>
        </div>
      )}

      {onAskSuggestion && result.has_answer && sources.length > 0 && (
        <div className="mt-3.5 flex flex-wrap gap-1.5" aria-label="Suggested follow-up questions">
          {[...new Set(sources.map((source) => source.filename).filter(Boolean))]
            .slice(0, 3)
            .map((filename) => (
              <button
                key={filename}
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-rail px-2.5 py-1 text-xs text-secondary transition-colors hover:border-control hover:bg-subtle hover:text-content"
                onClick={() =>
                  onAskSuggestion(`What other relevant details are in ${filename.slice(0, 100)}?`)
                }
              >
                <Sparkles className="size-3 text-muted" strokeWidth={1.75} aria-hidden="true" />
                Explore {filename.slice(0, 40)}
              </button>
            ))}
        </div>
      )}

      {historyId && result.has_answer && sources.length > 0 && !result.sql && (
        <VerificationControl key={historyId} path={"/knowledge/answers/" + encodeURIComponent(historyId) + "/verification"}
          initial={result.verification} canVerify />
      )}

      {historyId && !result.has_answer && !result.conflict && !result.sql && !sources.length && (
        <div className="mt-4 space-y-2">
          {accessRequest && <p className="text-xs text-secondary" role="status">
            {{ Pending: "Access request pending review.", Approved: "Access approved. Ask the question again.",
              Denied: "Access request declined.", Revoked: "Access request revoked." }[accessRequest]}
          </p>}
          {!accessRequest && <p className="text-xs text-secondary">Share this question with a reviewer to request access.</p>}
          <Button type="button" variant="secondary" size="sm" disabled={accessPending} onClick={requestAccess}>
            {accessRequest ? "Check request status" : "Request access"}
          </Button>
          {accessError && <StatusBanner tone="error" message={accessError} />}
        </div>
      )}
      {historyId && !result.sql && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2" aria-label="Rate this answer">
            <button
              type="button"
              aria-label="Helpful answer"
              aria-pressed={ratingState === "up"}
              disabled={ratingBusy}
              onClick={() => rate("up")}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                ratingState === "up"
                  ? "border-success/30 bg-success-subtle text-success"
                  : "border-line bg-rail text-muted hover:border-control hover:text-content"
              }`}
            >
              <ThumbsUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Helpful
            </button>
            <button
              type="button"
              aria-label="Unhelpful answer"
              aria-pressed={ratingState === "down"}
              disabled={ratingBusy}
              onClick={() => rate("down")}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                ratingState === "down"
                  ? "border-danger/30 bg-danger-subtle text-danger"
                  : "border-line bg-rail text-muted hover:border-control hover:text-content"
              }`}
            >
              <ThumbsDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Needs work
            </button>
            {ratingState === "up" && (
              <span role="status" className="text-xs text-muted">
                Thanks for your feedback.
              </span>
            )}
            {ratingState === "down" && !feedbackState && (
              <button
                type="button"
                className="text-xs font-medium text-accent hover:underline"
                onClick={() => setShowFeedback((open) => !open)}
              >
                {showFeedback ? "Close form" : "Add correction"}
              </button>
            )}
          </div>

          {feedbackState ? (
            <p role="status" className="mt-2 text-xs text-success">
              {feedbackState}
            </p>
          ) : (
            showFeedback && (
              <form className="mt-3 flex max-w-xl flex-col gap-3 rounded-lg border border-line bg-rail p-3.5" onSubmit={sendFeedback}>
                <Select
                  label="Reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                >
                  <option value="incorrect">Incorrect</option>
                  <option value="incomplete">Incomplete</option>
                  <option value="unsupported">Unsupported by sources</option>
                  <option value="citation">Citation problem</option>
                  <option value="other">Other</option>
                </Select>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                  Suggested correction (optional)
                  <textarea
                    className="form-control min-h-20 resize-y"
                    rows={3}
                    maxLength={2000}
                    value={correction}
                    onChange={(event) => setCorrection(event.target.value)}
                  />
                </label>
                <Checkbox
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  label="Share reason and correction for evaluation review"
                  description="The original question, answer, and sources are not shared."
                />
                {feedbackError && <StatusBanner tone="error" message={feedbackError} />}
                <Button type="submit" variant="secondary" size="sm" className="w-fit" disabled={!consent}>
                  Send for review
                </Button>
              </form>
            )
          )}
        </div>
      )}
    </article>
  );
}
