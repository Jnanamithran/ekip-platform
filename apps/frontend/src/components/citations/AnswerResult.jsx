import Card from "../ui/Card";
import CitationTab from "./CitationTab";

export default function AnswerResult({ result, onPreview, onTextPreview, onVisualPreview }) {
  const { answer, sources = [] } = result;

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
