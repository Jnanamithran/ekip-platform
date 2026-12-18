import { useEffect, useMemo, useRef, useState } from "react";
import {
  askQuestion, askSql, branchConversation, classifyQuestionRoute, createConversation, deleteConversation,
  getAnswerHistory, getAskProgress,
  getConversations, getQueryableDataSources, getSavedPrompts, renameConversation,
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
import ChatSidebar from "../components/chat/ChatSidebar";
import ChatActionDialog from "../components/chat/ChatActionDialog";
import { promptCommand } from "../lib/promptCommand";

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
  const [drafts, setDrafts] = useState({});
  const [savedPrompts, setSavedPrompts] = useState([]);
  const [dialogAction, setDialogAction] = useState(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [notice, setNotice] = useState("");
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
  const activeConversationIdRef = useRef("");
  const autoRoute = sourceId === "auto";
  const database = canQueryData
    ? (autoRoute ? dataSources[0] : dataSources.find(({ id }) => id === sourceId))
    : undefined;
  const canSubmit = !pending && !clearing && !historyLoading && Boolean(
    query.trim() && conversationId && !(branchSourceTurnId && database) &&
      (autoRoute ? canSearchDocuments && canQueryData && database : database || (canSearchDocuments && !sourceId))
  );
  const slashCommands = useMemo(() => {
    if (!/^\/[^\s]*$/.test(query)) return [];
    const typed = query.toLowerCase();
    return savedPrompts.filter((prompt) => promptCommand(prompt.name).startsWith(typed));
  }, [query, savedPrompts]);

  function updateQuery(value) {
    setQuery(value);
    if (conversationId) setDrafts((current) => ({ ...current, [conversationId]: value }));
  }

  function applyPrompt(prompt) {
    updateQuery(prompt.content);
  }

  function appendHistory(conversation, entry) {
    if (activeConversationIdRef.current === conversation) {
      setHistory((entries) => [...entries, entry]);
    }
  }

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
        const empty = owned.filter((item) => item._count?.answers === 0);
        const staleEmpty = empty.slice(1);
        if (staleEmpty.length) {
          await Promise.all(staleEmpty.map(({ id }) => deleteConversation(id)));
          const keepId = empty[0]?.id;
          owned = owned.filter((item) => item._count?.answers !== 0 || item.id === keepId);
        }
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
        activeConversationIdRef.current = owned[0].id;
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
    let active = true;
    getSavedPrompts().then(({ prompts }) => { if (active) setSavedPrompts(prompts); }).catch(() => {});
    return () => { active = false; };
  }, []);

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
    const activeConversation = conversations.find(({ id }) => id === conversationId);
    if (activeConversation?.title === "New conversation") {
      setConversations((items) => items.map((item) => item.id === conversationId
        ? { ...item, title: question.query.trim().slice(0, 80) } : item));
    }
    setDrafts((current) => ({ ...current, [conversationId]: "" }));
    setPending({ ...question, database, branching: Boolean(sourceTurnId), conversationId });
    setProcessingStage("Starting your search");
    setProgressError("");
    setQuery("");

    let targetConversationId = conversationId;
    let answerSaved = false;
    try {
      if (sourceTurnId) {
        const branched = await branchConversation(conversationId, sourceTurnId);
        targetConversationId = branched.conversation.id;
        setConversations((items) => [{ ...branched.conversation, _count: { answers: 0 } }, ...items]);
        if (activeConversationIdRef.current === conversationId) {
          activeConversationIdRef.current = targetConversationId;
          setConversationId(targetConversationId);
        }
        setPending((current) => current ? { ...current, conversationId: targetConversationId } : current);
        setBranchSourceTurnId("");
        const saved = await getAnswerHistory(targetConversationId);
        if (activeConversationIdRef.current === targetConversationId) {
          setHistory(saved.entries.map(mapHistoryEntry));
        }
        setConversations((items) => items.map((item) => item.id === targetConversationId
          ? { ...item, _count: { answers: saved.entries.length } } : item));
      }
      if (autoRoute) {
        setPending((current) => ({ ...current, database, autoRoute: true, conversationId: targetConversationId }));
        setProcessingStage("Choosing a source");
        const { route } = await classifyQuestionRoute(question.query);
        if (route === "documents") {
          const result = await askQuestion(question.query, question.id, targetConversationId, verifyClaim);
          answerSaved = true;
          appendHistory(targetConversationId, { ...question, id: result.history_id || question.id, result });
        } else if (route === "sql") {
          const sqlResult = await askSql(question.query, database.id, targetConversationId);
          answerSaved = true;
          appendHistory(targetConversationId, {
            ...question, id: sqlResult.history_id || question.id, sourceName: database.name, sqlResult,
          });
        } else {
          const [documents, sql] = await Promise.allSettled([
            askQuestion(question.query, question.id, targetConversationId, verifyClaim),
            askSql(question.query, database.id, targetConversationId),
          ]);
          answerSaved = documents.status === "fulfilled" || sql.status === "fulfilled";
          appendHistory(targetConversationId, {
            ...question,
            sourceName: `Documents and ${database.name}`,
            mixedResult: {
              documents: documents.status === "fulfilled" ? documents.value : { error: documents.reason?.message || "Document search failed." },
              sql: sql.status === "fulfilled" ? sql.value : { error: sqlErrorMessage(sql.reason || {}) },
            },
          });
        }
      } else if (database) {
        const sqlResult = await askSql(question.query, database.id, targetConversationId);
        answerSaved = true;
        appendHistory(targetConversationId, {
          ...question, id: sqlResult.history_id || question.id, sourceName: database.name, sqlResult,
        });
      } else {
        const result = await askQuestion(question.query, question.id, targetConversationId, verifyClaim);
        answerSaved = true;
        appendHistory(targetConversationId, { ...question, id: result.history_id || question.id, result });
      }
    } catch (err) {
      const error = database ? sqlErrorMessage(err) : err.message;
      appendHistory(targetConversationId, { ...question, sourceName: database?.name, result: { error } });
    } finally {
      if (answerSaved) {
        setConversations((items) => items.map((item) => item.id === targetConversationId
          ? { ...item, _count: { answers: (item._count?.answers || 0) + 1 } } : item));
      }
      setPending(null);
    }
  }

  async function openConversation(id) {
    if (clearing || id === conversationId) return;
    if (conversationId) setDrafts((current) => ({ ...current, [conversationId]: query }));
    activeConversationIdRef.current = id;
    setConversationId(id);
    setQuery(drafts[id] || "");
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
    if (clearing) return;
    const current = conversations.find(({ id }) => id === conversationId);
    if (!pending && current && history.length === 0 && !query.trim() && current._count?.answers === 0) {
      setBranchSourceTurnId("");
      setHistory([]);
      return;
    }
    setClearing(true);
    setHistoryError("");
    try {
      const created = await createConversation();
      setConversations((items) => [{ ...created.conversation, _count: { answers: 0 } }, ...items]);
      if (conversationId) setDrafts((items) => ({ ...items, [conversationId]: query }));
      activeConversationIdRef.current = created.conversation.id;
      setConversationId(created.conversation.id);
      setQuery("");
      setBranchSourceTurnId("");
      setHistory([]);
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setClearing(false);
    }
  }

  function startChatAction(type, conversation) {
    if (clearing || pending || !conversation || conversation.shared) return;
    setDialogError("");
    setDialogAction({ type, conversation });
  }

  async function submitChatAction(value) {
    if (!dialogAction || dialogBusy) return;
    const { type, conversation } = dialogAction;
    setDialogBusy(true);
    setDialogError("");
    try {
      if (type === "rename") {
        const updated = await renameConversation(conversation.id, value.trim());
        setConversations((items) => items.map((item) => item.id === conversation.id
          ? { ...item, title: updated.title } : item));
      } else if (type === "share") {
        await shareConversation(conversation.id, value.trim());
        setNotice("Chat shared. Viewers will only see answers whose sources they can access.");
      } else {
        await deleteConversation(conversation.id);
        let remaining = conversations.filter(({ id }) => id !== conversation.id);
        setDrafts((current) => { const next = { ...current }; delete next[conversation.id]; return next; });
        if (conversation.id === conversationId) {
          if (remaining.length) {
            const next = remaining[0];
            activeConversationIdRef.current = next.id;
            setConversationId(next.id);
            setQuery(drafts[next.id] || "");
            const saved = next.shared
              ? await getSharedConversation(next.id)
              : await getAnswerHistory(next.id);
            setHistory(next.shared
              ? saved.turns.map((turn) => turn.withheld
                ? { id: turn.id, query: "Restricted turn", result: { error: "This turn is hidden because one or more cited sources are not available to you." } }
                : { id: turn.id, query: turn.query, result: { answer: turn.answer, sources: turn.sources, model: turn.model, has_answer: turn.has_answer } })
              : saved.entries.map(mapHistoryEntry));
          } else {
            const created = await createConversation();
            remaining = [{ ...created.conversation, _count: { answers: 0 } }];
            activeConversationIdRef.current = created.conversation.id;
            setConversationId(created.conversation.id);
            setQuery("");
            setHistory([]);
          }
        }
        setConversations(remaining);
      }
      setDialogAction(null);
    } catch (err) {
      setDialogError(err.message || "Could not complete this action.");
    } finally {
      setDialogBusy(false);
    }
  }

  return (
    <PageTransition className="flex min-h-full min-w-0 gap-4">
      <ChatSidebar
        conversations={conversations}
        conversationId={conversationId}
        disabled={clearing || historyLoading}
        canShare={canSearchDocuments}
        onNew={newConversation}
        onOpen={openConversation}
        onAction={startChatAction}
      />
      <div className="page-stack min-w-0 max-w-4xl flex-1 pb-36">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Ask</h1>
        {conversations.find(({ id }) => id === conversationId)?.shared && <span className="text-sm text-muted">Shared chat</span>}
      </div>

      <div className="flex flex-col gap-6">
        {historyLoading && <p role="status" className="text-sm text-muted">Loading question history.</p>}
        {historyError && <p role="alert" className="notice notice-error">{historyError}</p>}
        {notice && <p role="status" className="notice notice-success">{notice}</p>}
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

        {pending && pending.conversationId === conversationId && (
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
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 md:left-[calc(var(--sidebar-width)+16rem)] lg:px-8">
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
            onChange={(e) => updateQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                const exact = slashCommands.find((item) => promptCommand(item.name).toLowerCase() === query.toLowerCase());
                if (exact) {
                  e.preventDefault();
                  applyPrompt(exact);
                  return;
                }
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Ask a question…"
            className="form-control w-full resize-none"
          />
          {slashCommands.length > 0 && (
            <div role="listbox" aria-label="Saved prompt commands" className="max-h-48 overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-lg">
              {slashCommands.map((prompt) => (
                <button key={prompt.id} type="button" role="option" aria-selected="false"
                  className="flex min-h-10 w-full items-center justify-between gap-3 rounded px-3 text-left text-sm hover:bg-subtle"
                  onClick={() => applyPrompt(prompt)}>
                  <span className="truncate font-mono text-accent">{promptCommand(prompt.name)}</span>
                  <span className="truncate text-muted">{prompt.name}</span>
                </button>
              ))}
            </div>
          )}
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
      <ChatActionDialog
        key={dialogAction ? `${dialogAction.type}-${dialogAction.conversation.id}` : "closed"}
        action={dialogAction}
        busy={dialogBusy}
        error={dialogError}
        onClose={() => setDialogAction(null)}
        onSubmit={submitChatAction}
      />
    </PageTransition>
  );
}
