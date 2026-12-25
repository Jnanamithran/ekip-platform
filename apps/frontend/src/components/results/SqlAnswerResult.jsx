import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Code2, Copy, Database, MessageSquare, Table2 } from "lucide-react";
import Card from "../ui/Card";
import Badge from "../ui/Badge";
import StatusBanner from "../ui/StatusBanner";
import ResultsView from "./ResultsView";

function renderFormattedInline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={index}
          className="rounded border border-line bg-rail px-1.5 py-0.5 font-mono text-[12px] text-content"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-content">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}

function FormattedSummary({ text }) {
  const lines = text.split("\n");
  return (
    <div className="prose-response max-w-[68ch] space-y-1.5 wrap-anywhere text-content">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("- ")) {
          return (
            <div key={index} className="flex items-start gap-2 pl-1 text-sm leading-relaxed">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1">{renderFormattedInline(trimmed.slice(2))}</span>
            </div>
          );
        }
        if (!trimmed) return <div key={index} className="h-1" aria-hidden="true" />;
        return (
          <p key={index} className="leading-relaxed">
            {renderFormattedInline(line)}
          </p>
        );
      })}
    </div>
  );
}

export default function SqlAnswerResult({ result }) {
  const hasRows = result.rows.length > 0;
  const hasSql = typeof result.sql === "string" && result.sql.trim().length > 0;
  const isSchemaReply = result.intent === "schema_question";
  const isChatReply = result.intent === "meta_or_chat";
  const cannotAnswerReason = result.cannot_answer_reason;
  const [sqlOpen, setSqlOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copySql() {
    if (!result.sql) return;
    try {
      await navigator.clipboard.writeText(result.sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isSchemaReply ? (
            <Badge tone="accent">
              <Table2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
              Authorized Schema
            </Badge>
          ) : isChatReply ? (
            <Badge tone="neutral">
              <MessageSquare className="size-3" strokeWidth={1.75} aria-hidden="true" />
              Assistant
            </Badge>
          ) : (
            <Badge tone="neutral">
              <Database className="size-3" strokeWidth={1.75} aria-hidden="true" />
              PostgreSQL
            </Badge>
          )}
          {hasSql && (
            <span className="font-mono text-xs tabular-nums text-muted">
              {result.row_count} {result.row_count === 1 ? "row" : "rows"}
            </span>
          )}
        </div>

        {result.sql && (
          <button
            type="button"
            onClick={() => setSqlOpen((open) => !open)}
            aria-expanded={sqlOpen}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-rail px-2.5 py-1 font-mono text-xs text-secondary transition-colors hover:border-control hover:text-content"
          >
            <Code2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{sqlOpen ? "Hide SQL" : "View SQL"}</span>
            {sqlOpen ? (
              <ChevronDown className="size-3" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {result.interpreted_question && (
        <p role="status" className="text-xs text-muted">
          Interpreting your question as: <span className="text-secondary">{result.interpreted_question}</span>
        </p>
      )}

      {cannotAnswerReason && !hasSql ? (
        <StatusBanner
          tone="warning"
          title="Could not generate a database query"
          message={cannotAnswerReason}
        />
      ) : (isSchemaReply || isChatReply || (hasRows && result.summary)) ? (
        <FormattedSummary text={result.summary} />
      ) : null}

      {result.sql && sqlOpen && (
        <div className="overflow-hidden rounded-lg border border-line bg-rail">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <span className="text-[11px] text-muted">
              Validated SQL with automatic tenant &amp; workspace scope filters
            </span>
            <button
              type="button"
              onClick={copySql}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] text-secondary transition-colors hover:bg-subtle hover:text-content"
            >
              {copied ? (
                <>
                  <Check className="size-3 text-success" strokeWidth={2} aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          </div>
          <pre
            className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-content"
            aria-label="SQL query"
          >
            <code>{result.sql}</code>
          </pre>
        </div>
      )}

      {result.truncated && (
        <StatusBanner
          tone="info"
          message={`Showing the first ${result.row_count} rows. Narrow your question to see fewer results.`}
        />
      )}

      {!isSchemaReply && !isChatReply && !cannotAnswerReason && (
        hasRows ? (
          <ResultsView result={result} />
        ) : (
          <p role="status" className="text-sm text-muted">
            {result.sql ? "No rows matched your question." : result.summary || "No results were available from this data source."}
          </p>
        )
      )}
    </Card>
  );
}
