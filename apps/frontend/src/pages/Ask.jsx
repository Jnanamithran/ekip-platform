import { useEffect, useRef, useState } from "react";
import {
  askQuestion, askSql, branchConversation, classifyQuestionRoute, clearAnswerHistory, createConversation, deleteConversation,
  getAnswerHistory, getAskProgress,
  getConversations, getQueryableDataSources, renameConversation,
  getSharedConversation, getSharedConversations, shareConversation,
} from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import AnswerResult from "../components/citations/AnswerResult";
import PageImagePreview from "../components/citations/PageImagePreview";
import TextPreviewModal from "../components/citations/TextPreviewModal";
import PdfPreview from "../components/documents/PdfPreview";
import FadeIn from "../components/motion/FadeIn";
import PageTransition from "../components/motion/PageTransition";
import SqlAnswerResult from "../components/results/SqlAnswerResult";
import Button from "../components/ui/Button";

function mapHistoryEntry(entry) {
  const { id, query, result, rating } = entry;
  const claimStatus = result.answer?.match(/^Claim (supported|contradicted)/)?.[1]
    ?? (result.answer?.startsWith("Not found in the authorized documents.") ? "not_found" : undefined);
  if (typeof result.sql === "string") {
    if (
      Array.isArray(result.columns) &&
      Array.isArray(result.rows) &&
      typeof result.row_count === "number" &&
      typeof result.truncated === "boolean" &&
      result.chart_hint !== undefined
    ) {
      return {
        id,
        query,
        rating,
        sqlResult: {
          sql: result.sql,
          summary: result.summary || result.answer || "",
          columns: result.columns,
          rows: result.rows,
          row_count: result.row_count,
          truncated: result.truncated,
          chart_hint: result.chart_hint,
        },
      };
    }
    return { id, query, rating, legacySqlAnswer: result };
  }
  return { id, query, rating, result: claimStatus ? { ...result, claim_status: claimStatus } : result };
}

function sqlErrorMessage(error) {
  if (error.status === 504) return "The query took too long. Try narrowing your question.";
  if (error.status === 403) return "You don't have access to query this data source.";
  if (error.status === 404) return "This data source is no longer available. Select another source.";
  if (error.status === 429) return "Too many queries. Wait a moment and try again.";
  if (error.status === 400 || error.status === 422) return "The query was rejected. Try rephrasing your question.";
  return "The query could not run. Try again in a moment.";
}

export default function Ask() {
  const { user } = useAuth();
  const canSearchDocuments = hasPermission(user, "documents:search");
  const canQueryData = hasPermission(user, "data:query");
  const [query, setQuery] = useState("");
  const [verifyClaim, setVerifyClaim] = useState(false);
  const [dataSources, setDataSources] = useState([]);
  const [sourceId, setSourceId] = useState("");
  const [loadingSources, setLoadingSources] = useState(canQueryData);
  const [sourceError, setSourceError] = useState("");
  const [history, setHistory] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState("");
  const [branchSourceTurnId, setBranchSourceTurnId] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [pending, setPending] = useState(null);
  const [processingStage, setProcessingStage] = useState("");
  const [progressError, setProgressError] = useState("");
  const [preview, setPreview] = useState(null);
  const [textPreview, setTextPreview] = useState(null);
  const [visualPreview, setVisualPreview] = useState(null);
  const latestMessageRef = useRef(null);
  const autoRoute = sourceId === "auto";
  const database = canQueryData
    ? (autoRoute ? dataSources[0] : dataSources.find(({ id }) => id === sourceId))
    : undefined;
  const canSubmit = !pending && !clearing && !historyLoading && Boolean(
    query.trim() && conversationId && !(branchSourceTurnId && database) &&
      (autoRoute ? canSearchDocuments && canQueryData && database : database || (canSearchDocuments && !sourceId))
  );

  useEffect(() => {
    const prompt = window.sessionStorage.getItem("ekip:ask-prompt");
    if (prompt) {
      window.sessionStorage.removeItem("ekip:ask-prompt");
      setQuery(prompt);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const result = await getConversations();
        let owned = result.conversations;
        if (!owned.length) {
          const created = await createConversation();
          owned = [created.conversation];
        }
        const shared = canSearchDocuments
          ? (await getSharedConversations()).conversations.map((item) => ({ ...item, shared: true }))
          : [];
        const available = [...owned, ...shared];
        if (!active) return;
        setConversations(available);
        setConversationId(owned[0].id);
        const saved = await getAnswerHistory(owned[0].id);
        if (active) setHistory(saved.entries.map(mapHistoryEntry));
      } catch (err) {
        if (active) setHistoryError(err.message);
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canSearchDocuments]);

  useEffect(() => {
    if (!canQueryData) return;
    let active = true;
    getQueryableDataSources()
      .then(({ data_sources }) => {
        if (active) setDataSources(data_sources);
      })
      .catch(() => {
        if (active) setSourceError("Could not load databases.");
      })
      .finally(() => {
        if (active) setLoadingSources(false);
      });
    return () => {
      active = false;
    };
  }, [canQueryData]);

  useEffect(() => {
    if (!historyLoading) {
      latestMessageRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [history.length, historyLoading, pending]);

  useEffect(() => {
    if (!pending || pending.database) return;
    const requestId = pending.id;
    let active = true;
    let timer = window.setTimeout(pollProgress, 700);

    async function pollProgress() {
      try {
        const progress = await getAskProgress(requestId);
        if (active) {
          setProcessingStage(progress.stage);
          setProgressError("");
        }
      } catch (err) {
        if (active) setProgressError(`Search status unavailable: ${err.message}`);
      }
      if (active) timer = window.setTimeout(pollProgress, 700);
    }

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [pending]);

  async function runQuery() {
    if (!canSubmit) return;
    const question = { id: crypto.randomUUID(), query: query.trim() };
    const sourceTurnId = branchSourceTurnId;
    setPending({ ...question, database, branching: Boolean(sourceTurnId) });
    setProcessingStage("Starting your search");
    setProgressError("");
    setQuery("");

    try {
      let targetConversationId = conversationId;
      if (sourceTurnId) {
        const branched = await branchConversation(conversationId, sourceTurnId);
        targetConversationId = branched.conversation.id;
        setConversations((items) => [branched.conversation, ...items]);
        setConversationId(targetConversationId);
        setBranchSourceTurnId("");
        const saved = await getAnswerHistory(targetConversationId);
        setHistory(saved.entries.map(mapHistoryEntry));
      }
      if (autoRoute) {
        setPending({ ...question, database, autoRoute: true });
        setProcessingStage("Choosing a source");
        const { route } = await classifyQuestionRoute(question.query);
        if (route === "documents") {
          const result = await askQuestion(question.query, question.id, targetConversationId, verifyClaim);
          setHistory((entries) => [...entries, { ...question, id: result.history_id || question.id, result }]);
        } else if (route === "sql") {
          const sqlResult = await askSql(question.query, database.id, targetConversationId);
          setHistory((entries) => [...entries, {
            ...question, id: sqlResult.history_id || question.id, sourceName: database.name, sqlResult,
          }]);
        } else {
          const [documents, sql] = await Promise.allSettled([
            askQuestion(question.query, question.id, targetConversationId, verifyClaim),
            askSql(question.query, database.id, targetConversationId),
          ]);
          setHistory((entries) => [...entries, {
            ...question,
            sourceName: `Documents and ${database.name}`,
            mixedResult: {
              documents: documents.status === "fulfilled" ? documents.value : { error: documents.reason?.message || "Document search failed." },
              sql: sql.status === "fulfilled" ? sql.value : { error: sqlErrorMessage(sql.reason || {}) },
            },
          }]);
        }
      } else if (database) {
        const sqlResult = await askSql(question.query, database.id, targetConversationId);
        setHistory((entries) => [...entries, {
          ...question, id: sqlResult.history_id || question.id, sourceName: database.name, sqlResult,
        }]);
      } else {
        const result = await askQuestion(question.query, question.id, targetConversationId, verifyClaim);
        setHistory((entries) => [...entries, { ...question, id: result.history_id || question.id, result }]);
      }
    } catch (err) {
      const error = database ? sqlErrorMessage(err) : err.message;
      setHistory((entries) => [...entries, { ...question, sourceName: database?.name, result: { error } }]);
    } finally {
      setPending(null);
    }
  }

  async function openConversation(id) {
    if (clearing || pending || id === conversationId) return;
    setConversationId(id);
    setBranchSourceTurnId("");
    setHistoryLoading(true);
    setHistoryError("");
    setHistory([]);
    try {
      const selected = conversations.find((item) => item.id === id);
      if (selected?.shared) {
        const shared = await getSharedConversation(id);
        setHistory(shared.turns.map((turn) => turn.withheld
          ? { id: turn.id, query: "Restricted turn", result: { error: "This turn is hidden because one or more cited sources are not available to you." } }
          : { id: turn.id, query: turn.query, result: { answer: turn.answer, sources: turn.sources, model: turn.model, has_answer: turn.has_answer } }));
      } else {
        const saved = await getAnswerHistory(id);
        setHistory(saved.entries.map(mapHistoryEntry));
      }
      setPreview(null);
      setTextPreview(null);
      setVisualPreview(null);
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function newConversation() {
    if (clearing || pending) return;
    setClearing(true);
    setHistoryError("");
    try {
      const created = await createConversation();
      setConversations((items) => [created.conversation, ...items]);
      setConversationId(created.conversation.id);
      setBranchSourceTurnId("");
      setHistory([]);
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setClearing(false);
    }
  }

  async function renameCurrentConversation() {
    const current = conversations.find(({ id }) => id === conversationId);
    if (!current || current.shared || clearing || pending) return;
    const title = window.prompt("Conversation name", current.title);
    if (title == null || !title.trim()) return;
    setHistoryError("");
    try {
      const updated = await renameConversation(conversationId, title.trim());
      setConversations((items) => items.map((item) => item.id === conversationId
        ? { ...item, title: updated.title } : item));
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function deleteCurrentConversation() {
    if (clearing || pending || !conversationId || conversations.find(({ id }) => id === conversationId)?.shared) return;
    if (!window.confirm("Delete this conversation and its saved turns? This cannot be undone.")) return;
    setClearing(true);
    setHistoryError("");
    try {
      await deleteConversation(conversationId);
      const remaining = conversations.filter(({ id }) => id !== conversationId);
      if (remaining.length) {
        setConversations(remaining);
        setConversationId(remaining[0].id);
        setBranchSourceTurnId("");
        const saved = await getAnswerHistory(remaining[0].id);
        setHistory(saved.entries.map(mapHistoryEntry));
      } else {
        const created = await createConversation();
        setConversations([created.conversation]);
        setConversationId(created.conversation.id);
        setBranchSourceTurnId("");
        setHistory([]);
      }
      setPreview(null);
      setTextPreview(null);
      setVisualPreview(null);
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setClearing(false);
    }
  }

  async function shareCurrentConversation() {
    if (clearing || pending || !conversationId || conversations.find(({ id }) => id === conversationId)?.shared) return;
    const email = window.prompt("Workspace member email");
    if (!email?.trim()) return;
    setHistoryError("");
    try {
      await shareConversation(conversationId, email.trim());
      window.alert("Conversation shared. Each answer checks source access when opened.");
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  return (
    <PageTransition className="page-stack min-h-full max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Ask</h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="conversation-select">Conversation</label>
          <select id="conversation-select" className="form-control max-w-xs" value={conversationId}
            disabled={clearing || historyLoading || !conversations.length}
            onChange={(event) => openConversation(event.target.value)}>
            {conversations.map((item) => <option key={item.id} value={item.id}>{item.shared ? `Shared: ${item.title}` : item.title}</option>)}
          </select>
          <Button type="button" variant="secondary" disabled={clearing || Boolean(pending)} onClick={newConversation}>New chat</Button>
          <Button type="button" variant="secondary" disabled={clearing || Boolean(pending) || historyLoading} onClick={renameCurrentConversation}>Rename</Button>
          {canSearchDocuments && <Button type="button" variant="secondary" disabled={clearing || Boolean(pending) || historyLoading || conversations.find(({ id }) => id === conversationId)?.shared} onClick={shareCurrentConversation}>Share</Button>}
          <Button type="button" variant="secondary" disabled={clearing || Boolean(pending) || historyLoading} onClick={deleteCurrentConversation}>Delete chat</Button>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        {historyLoading && <p role="status" className="text-sm text-muted">Loading question history.</p>}
        {historyError && <p role="alert" className="notice notice-error">{historyError}</p>}
        {history.map((entry) => {
          const isSql = "sqlResult" in entry || "legacySqlAnswer" in entry;
          return (
            <FadeIn key={entry.id} className="flex min-w-0 flex-col gap-3">
              <div className="max-w-[85%] self-end rounded-lg border border-line bg-subtle px-4 py-3">
                <p className="mb-1 text-xs wrap-anywhere text-muted">{entry.sourceName ?? (isSql ? "Database" : entry.result?.claim_status ? "Claim verification" : "Documents")}</p>
                <p className="text-sm font-medium whitespace-pre-line wrap-anywhere text-content">{entry.query}</p>
                {!isSql && entry.result && !entry.result.error && (
                  <button type="button" className="mt-2 text-xs text-muted underline"
                    disabled={Boolean(pending) || clearing}
                    onClick={() => {
                      setBranchSourceTurnId(entry.id);
                      setQuery(entry.query);
                    }}>
                    Edit and branch from here
                  </button>
                )}
              </div>
              {"sqlResult" in entry ? (
                <SqlAnswerResult result={entry.sqlResult} />
              ) : "legacySqlAnswer" in entry ? (
                <>
                  <AnswerResult result={entry.legacySqlAnswer} />
                  <p role="status" className="text-sm text-muted">
                    Rows weren&apos;t saved for this earlier database answer. Ask again to load its results.
                  </p>
                </>
              ) : entry.mixedResult ? (
                <div className="flex flex-col gap-3">
                  {entry.mixedResult.documents.error ? (
                    <p role="alert" className="notice notice-error">Documents: {entry.mixedResult.documents.error}</p>
                  ) : (
                    <AnswerResult result={entry.mixedResult.documents} onPreview={(documentId, filename, page, versionNumber) => {
                      setPreview({ documentId, filename, page, versionNumber });
                    }} onTextPreview={(filename, page, excerpt) => {
                      setTextPreview({ filename, page, excerpt });
                    }} onVisualPreview={(citation) => {
                      setVisualPreview(citation);
                    }} />
                  )}
                  {entry.mixedResult.sql.error ? (
                    <p role="alert" className="notice notice-error">Database: {entry.mixedResult.sql.error}</p>
                  ) : (
                    <SqlAnswerResult result={entry.mixedResult.sql} />
                  )}
                </div>
              ) : entry.result.error ? (
                <p role="alert" className="notice notice-error">{entry.result.error}</p>
              ) : (
                <AnswerResult result={entry.result} historyId={entry.id} rating={entry.rating}
                  onAskSuggestion={(suggestion) => setQuery(suggestion)} onPreview={(documentId, filename, page, versionNumber) => {
                  setPreview({ documentId, filename, page, versionNumber });
                }} onTextPreview={(filename, page, excerpt) => {
                  setTextPreview({ filename, page, excerpt });
                }} onVisualPreview={(citation) => {
                  setVisualPreview(citation);
                }} />
              )}
            </FadeIn>
          );
        })}

        {pending && (
          <FadeIn className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4" aria-live="polite">
            <p className="text-sm font-medium whitespace-pre-line wrap-anywhere text-content">{pending.query}</p>
            <div className="flex items-center gap-2 text-sm text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
              <span>{pending.database ? "Running your query…" : processingStage}</span>
            </div>
            {progressError && <p role="status" className="text-xs text-muted">{progressError}</p>}
          </FadeIn>
        )}
        <div ref={latestMessageRef} className="h-[calc(9rem+env(safe-area-inset-bottom))]" aria-hidden="true" />
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 md:left-(--sidebar-width) lg:px-8">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runQuery();
          }}
          className="mx-auto flex max-w-4xl flex-col gap-2"
        >
          <textarea
            aria-label={verifyClaim && !database ? "Claim to verify" : "Question"}
            rows={2}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Ask a question…"
            className="form-control w-full resize-none"
          />
          {branchSourceTurnId && (
            <div className="flex items-center justify-between gap-3 text-xs text-muted">
              <p role="status">Asking will create a branch. The original conversation stays saved.</p>
              <button type="button" className="underline" onClick={() => setBranchSourceTurnId("")}>Cancel branch</button>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <label className="flex min-w-0 items-center gap-2 text-sm text-muted">
              <span className="shrink-0">Search in</span>
              <select
                className="form-control truncate"
                value={sourceId}
                disabled={Boolean(pending) || !canQueryData || dataSources.length === 0}
                onChange={(e) => setSourceId(e.target.value)}
              >
                {canSearchDocuments ? (
                  <option value="">Documents</option>
                ) : (
                  <option value="" disabled>
                    {loadingSources ? "Loading databases…" : dataSources.length || sourceError ? "Select a database" : "No databases available"}
                  </option>
                )}
                {canSearchDocuments && canQueryData && dataSources.length > 0 && (
                  <option value="auto">Choose source automatically</option>
                )}
                {canQueryData && dataSources.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <Button type="submit" disabled={!canSubmit}>
              {pending ? "Checking…" : verifyClaim && !database ? "Verify claim" : "Ask"}
            </Button>
          </div>
          {canSearchDocuments && !database && (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={verifyClaim} onChange={(event) => setVerifyClaim(event.target.checked)} />
              Verify a claim
            </label>
          )}
          {sourceError && <p role="alert" className="text-xs text-danger">{sourceError}</p>}
          {canSearchDocuments && canQueryData && !sourceError && dataSources.length === 0 && (
            <p role="status" className="text-xs text-muted">{loadingSources ? "Loading databases…" : "No databases available"}</p>
          )}
        </form>
      </div>
      {preview && (
        <PdfPreview
          documentId={preview.documentId}
          filename={preview.filename}
          page={preview.page}
          versionNumber={preview.versionNumber}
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
