import type { Answer, CitationActions } from "./citationTypes";
import Card from "../ui/Card";
import CitationTab from "./CitationTab";

export default function AnswerResult({ result, onPreview, onTextPreview, onVisualPreview }: CitationActions & { result: Answer }) {
  const { answer, sources = [] } = result;

  return (
    <Card className="p-4 sm:p-6">
      <p className="max-w-[68ch] text-base leading-relaxed whitespace-pre-line wrap-anywhere text-content">
        {answer?.split(/(\[SOURCE \d+\])/g).map((part, index) =>
          index % 2 === 0 ? part : (
            <span className="source-label" key={index}>{part}</span>
          )
        )}
      </p>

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
              index={i + 1}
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
