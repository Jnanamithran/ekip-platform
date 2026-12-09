import AnswerResult from "../citations/AnswerResult";
import ResultsView from "./ResultsView";
import type { SqlResult } from "./sqlResultTypes";

export default function SqlAnswerResult({ result }: { result: SqlResult }) {
  const hasRows = result.rows.length > 0;
  return (
    <>
      {(hasRows || result.sql) && (
        <AnswerResult result={{ answer: hasRows ? result.summary : undefined, sql: result.sql ?? undefined }} />
      )}
      {hasRows ? (
        <>
          {result.truncated && (
            <p role="status" className="text-sm text-muted">
              Showing the first {result.row_count} rows. Narrow your question to see fewer results.
            </p>
          )}
          <ResultsView result={result} />
        </>
      ) : (
        <p role="status" className="text-sm text-muted">
          {result.sql ? "No rows matched your question." : "No results were available from this data source."}
        </p>
      )}
    </>
  );
}
