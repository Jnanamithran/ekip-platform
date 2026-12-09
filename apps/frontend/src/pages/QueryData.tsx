import { useEffect, useState, type FormEvent } from "react";
import AnswerResult from "../components/citations/AnswerResult";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import ResultsView from "../components/results/ResultsView";
import type { SqlResult } from "../components/results/sqlResultTypes";
import { askSql, getQueryableDataSources } from "../lib/apiClient";

function sqlErrorMessage(error: Error & { status?: number }) {
  if (error.status === 504) return "The query took too long. Try narrowing your question.";
  if (error.status === 403) return "You don?t have access to query this data source.";
  if (error.status === 404) return "This data source is no longer available. Select another source.";
  if (error.status === 429) return "Too many queries. Wait a moment and try again.";
  if (error.status === 400 || error.status === 422) return "The query was rejected. Try rephrasing your question.";
  return "The query could not run. Try again in a moment.";
}

export default function QueryData() {
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<SqlResult | null>(null);
  const [loadingSources, setLoadingSources] = useState(true);
  const [searching, setSearching] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getQueryableDataSources()
      .then(({ data_sources }) => {
        if (!active) return;
        setSources(data_sources);
        setSourceId(data_sources[0]?.id || "");
      })
      .catch(() => { if (active) setSourceError("Could not load data sources."); })
      .finally(() => { if (active) setLoadingSources(false); });
    return () => { active = false; };
  }, []);

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (searching || !sourceId || !question.trim()) return;
    setResult(null);
    setError("");
    setSearching(true);
    try {
      setResult(await askSql(question.trim(), sourceId));
    } catch (error) {
      setError(sqlErrorMessage(error as Error));
    } finally {
      setSearching(false);
    }
  }

  return (
    <PageTransition className="page-stack min-w-0 max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight text-content">Query data</h1>
      <Card className="min-w-0 max-w-full p-4 sm:p-6">
        <form onSubmit={run} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Data source
            <select className="form-control min-w-0" value={sourceId} disabled={loadingSources || searching}
              onChange={(event) => setSourceId(event.target.value)}>
              {!sources.length && <option value="">{loadingSources ? "Loading sources?" : "No data sources"}</option>}
              {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
            </select>
          </label>
          {sourceError && <p role="alert" className="text-sm text-danger">{sourceError}</p>}
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            Question
            <input className="form-control min-w-0" value={question} required disabled={searching}
              onChange={(event) => setQuestion(event.target.value)} />
          </label>
          <Button type="submit" className="justify-self-start" disabled={!sourceId || !question.trim() || searching}>
            {searching ? "Running query?" : "Run query"}
          </Button>
        </form>
      </Card>
      <div aria-busy={searching} className="flex min-w-0 flex-col gap-3">
        {result && (
          <>
            {(result.rows.length > 0 || result.sql) && (
              <AnswerResult result={{ answer: result.rows.length ? result.summary : undefined, sql: result.sql ?? undefined }} />
            )}
            {result.rows.length > 0 ? (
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
        )}
      </div>
      {searching && <p role="status" className="text-sm text-muted">Running your query?</p>}
      {error && <p role="alert" className="notice notice-error">{error}</p>}
    </PageTransition>
  );
}
