import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowUp,
  Ellipsis,
  Share2,
  GitBranch,
  Loader2,
  Sparkles,
  Square,
  Users,
} from "lucide-react";
import {
  apiFetch,
  askQuestion,
  askSql,
  branchConversation,
  classifyQuestionRoute,
  createConversation,
  deleteConversation,
  getAnswerHistory,
  getConversations,
  getQueryableDataSources,
  getSavedPrompts,
  getSharedConversation,
  getSharedConversations,
  renameConversation,
  shareConversation,
} from "../lib/apiClient";
import { useAuth } from "../lib/AuthContext";
import { hasPermission } from "../lib/nav";
import AnswerResult from "../components/citations/AnswerResult";
import PageImagePreview from "../components/citations/PageImagePreview";
import SourceVerificationDrawer from "../components/citations/SourceVerificationDrawer";
import TextPreviewModal from "../components/citations/TextPreviewModal";
import PdfPreview from "../components/documents/PdfPreview";
import FadeIn from "../components/motion/FadeIn";
import SqlAnswerResult from "../components/results/SqlAnswerResult";
import Badge from "../components/ui/Badge";
import StatusBanner from "../components/ui/StatusBanner";
import ComposerControls from "../components/chat/ComposerControls";
import { PopoverMenu } from "../components/ui/Dropdown";
import ChatActionDialog from "../components/chat/ChatActionDialog";
import { promptCommand } from "../lib/promptCommand";

function mapHistoryEntry(entry) {
  const { id, query, result, rating } = entry;
  const claimStatus =
    result.answer?.match(/^Claim (supported|contradicted)/)?.[1] ??
    (result.answer?.startsWith("Not found in the authorized documents.") ? "not_found" : undefined);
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
  return {
    id,
    query,
    rating,
    result: claimStatus ? { ...result, claim_status: claimStatus } : result,
  };
}

function mapSharedTurns(turns) {
  return turns.map((turn) =>
    turn.withheld
      ? {
          id: turn.id,
          query: "Restricted turn",
          result: {
            error: "This turn is hidden because one or more cited sources are not available to you.",
          },
        }
      : {
          id: turn.id,
          query: turn.query,
          result: {
            answer: turn.answer,
            sources: turn.sources,
            unsupported_sentences: turn.unsupported_sentences,
            model: turn.model,
            has_answer: turn.has_answer,
          },
        }
  );
}

function sqlErrorMessage(error) {
  if (error.status === 504) return "The query took too long. Try narrowing your question.";
  if (error.status === 403) return "You don't have access to query this data source.";
  if (error.status === 404) return "This data source is no longer available. Select another source.";
  if (error.status === 429) return "Too many queries. Wait a moment and try again.";
  if (error.code === "NO_AUTHORIZED_TABLE" || error.code === "SQL_VALIDATION_FAILED") {
    return error.message;
  }
  if (error.status === 400 || error.status === 422) {
    return error.message && error.message !== "SQL query rejected"
      ? error.message
      : "The query could not be matched to your authorized tables. Try rephrasing or ask which tables you can access.";
  }
  return error.message || "The query could not run. Try again in a moment.";
}

const STARTER_PROMPTS = [
  "Summarize our latest policy updates",
  "What changed in the last quarter?",
  "Find the onboarding process",
];

export default function Ask() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, bootstrap } = useAuth();
  const canSearchDocuments = hasPermission(user, "documents:search");
  const canQueryData = hasPermission(user, "data:query");

  const [query, setQuery] = useState("");
  const [verifyClaim, setVerifyClaim] = useState(false);
  const [research, setResearch] = useState(false);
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
  const [pendingRuns, setPendingRuns] = useState({});
  const [projects, setProjects] = useState([]);
  const [chatSettings, setChatSettings] = useState({});
  const [chatMenu, setChatMenu] = useState(null);

  // Right-side Source Verification Drawer + optional full expand modals
  const [activeCitation, setActiveCitation] = useState(null);
  const [preview, setPreview] = useState(null);
  const [textPreview, setTextPreview] = useState(null);
  const [visualPreview, setVisualPreview] = useState(null);

  const latestMessageRef = useRef(null);
  const activeConversationIdRef = useRef("");
  const textareaRef = useRef(null);
  const pendingText = useRef(null);
  const pendingBuffersRef = useRef(new Map());
  const scrollQueued = useRef(false);
  const activeRequestsRef = useRef(new Map());
  const pending = pendingRuns[conversationId] || null;
  const processingStage = pending?.stage || "";

  const activeConversation = conversations.find(({ id }) => id === conversationId);
  const project = projects.find(({ id }) => id === activeConversation?.project_id);
  const settings = chatSettings[conversationId] || { modelId: "", thinking: false, scope: {} };
  const models = bootstrap?.availableModels || [];
  const effectiveModel = models.find(({ id }) => id === (settings.modelId || project?.default_model_id || bootstrap?.preferences.defaultModelId)) ||
    models.find(({ isDefault }) => isDefault) || models.find(({ modelId }) => modelId === user.chat_model);
  const accessKey = [user.workspace_id, user.role_id, ...(user.permissions || [])].join(":");
  const autoScroll = bootstrap?.preferences.autoScroll !== false;

  function updateSettings(changes) {
    setChatSettings((current) => ({ ...current, [conversationId]: { ...settings, ...changes } }));
  }
  function setMode(mode) {
    setResearch(mode === "research");
    setVerifyClaim(false);
    setSourceId(mode === "auto" ? "auto" : mode === "sql" ? dataSources[0]?.id || "" : "");
  }
  const autoRoute = sourceId === "auto";
  const database = canQueryData
    ? autoRoute
      ? dataSources[0]
      : dataSources.find(({ id }) => id === sourceId)
    : undefined;
  const canSend =
    !pending &&
    !clearing &&
    !historyLoading &&
    Boolean(
      conversationId &&
        !(branchSourceTurnId && database) &&
        (autoRoute
          ? canSearchDocuments && canQueryData && database
          : database || (canSearchDocuments && !sourceId))
    );

  const canSubmit = canSend && Boolean(query.trim());
  const canRecap = canSearchDocuments && Boolean(activeConversation && !activeConversation.shared) &&
    !pending && !clearing && !historyLoading && !branchSourceTurnId;

  const slashCommands = useMemo(() => {
    if (!/^\/[^\s]*$/.test(query)) return [];
    const typed = query.toLowerCase();
    return savedPrompts.filter((prompt) => promptCommand(prompt.name).startsWith(typed));
  }, [query, savedPrompts]);

  // Auto-grow composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [query]);

  useEffect(() => {
    const serverGenerating = history.some((entry) => entry.result?.model === "generating") && conversationId
      ? [conversationId]
      : [];
    const generatingIds = Array.from(new Set([...Object.keys(pendingRuns), ...serverGenerating]));
    window.dispatchEvent(new CustomEvent("ekip:threads", { detail: { conversations, conversationId, generatingIds } }));
  }, [conversations, conversationId, pendingRuns, history]);

  function updateQuery(value) {
    setQuery(value);
    if (conversationId) setDrafts((current) => ({ ...current, [conversationId]: value }));
  }

  function applyPrompt(prompt) {
    updateQuery(prompt.content);
    textareaRef.current?.focus();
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
        const requestedThreadId = new URLSearchParams(window.location.search).get("thread");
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
        const selected = available.find(({ id }) => id === requestedThreadId) || owned[0];
        if (!active) return;
        setConversations(available);
        activeConversationIdRef.current = selected.id;
        setConversationId(selected.id);
        const saved = selected.shared
          ? await getSharedConversation(selected.id)
          : await getAnswerHistory(selected.id);
        if (active) setHistory(selected.shared ? mapSharedTurns(saved.turns) : saved.entries.map(mapHistoryEntry));
      } catch (err) {
        if (active) setHistoryError(err.message);
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [canSearchDocuments, accessKey]);

  useEffect(() => {
    let active = true;
    getSavedPrompts()
      .then(({ prompts }) => {
        if (active) setSavedPrompts(prompts);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadDataSources = useCallback(() => {
    if (!canQueryData) return undefined;
    setLoadingSources(true);
    setSourceError("");
    let active = true;
    getQueryableDataSources()
      .then(({ data_sources }) => {
        if (active) setDataSources(data_sources);
      })
      .catch(() => {
        if (active) setSourceError("Unable to reach connected databases.");
      })
      .finally(() => {
        if (active) setLoadingSources(false);
      });
    return () => {
      active = false;
    };
  }, [canQueryData]);

  useEffect(() => loadDataSources(), [loadDataSources]);

  useEffect(() => {
    if (!historyLoading && autoScroll) {
      latestMessageRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [history.length, historyLoading, conversationId, autoScroll]);

  useEffect(() => () => {
    activeRequestsRef.current.forEach((req) => req.controller.abort());
    activeRequestsRef.current.clear();
  }, []);

  function stopQuery() {
    const activeReq = activeRequestsRef.current.get(conversationId);
    if (!activeReq) return;
    activeRequestsRef.current.delete(conversationId);
    activeReq.controller.abort();

    if (activeReq.previousTitle) {
      setConversations((items) =>
        items.map((item) =>
          item.id === activeReq.conversationId && (item._count?.answers || 0) === 0
            ? { ...item, title: activeReq.previousTitle }
            : item
        )
      );
    }
    if (activeReq.sourceTurnId && !activeReq.branched && activeConversationIdRef.current === activeReq.conversationId) {
      setBranchSourceTurnId(activeReq.sourceTurnId);
    }
    setPendingRuns((current) => {
      const next = { ...current };
      delete next[activeReq.conversationId];
      return next;
    });
    pendingBuffersRef.current.delete(activeReq.conversationId);
    setDrafts((draftMap) => ({
      ...draftMap,
      [activeReq.conversationId]: draftMap[activeReq.conversationId]?.trim()
        ? draftMap[activeReq.conversationId]
        : activeReq.query,
    }));
    if (activeConversationIdRef.current === activeReq.conversationId) {
      setQuery((current) => (current.trim() ? current : activeReq.query));
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }

  async function runQuery(repeat, { recap = false } = {}) {
    const questionText = (repeat ?? query).trim();
    if (!(recap ? canRecap : canSend) || !questionText) return;
    const question = { id: crypto.randomUUID(), query: questionText };
    const sourceTurnId = branchSourceTurnId;
    const activeConversation = conversations.find(({ id }) => id === conversationId);
    const hadDefaultTitle =
      activeConversation?.title === "New conversation" || activeConversation?.title === "New Chat";
    if (hadDefaultTitle) {
      setConversations((items) =>
        items.map((item) =>
          item.id === conversationId ? { ...item, title: question.query.trim().slice(0, 80) } : item
        )
      );
    }
    const controller = new AbortController();
    const requestMeta = {
      controller,
      query: question.query,
      conversationId,
      previousTitle: hadDefaultTitle ? activeConversation.title : null,
      sourceTurnId,
      branched: false,
    };
    activeRequestsRef.current.set(conversationId, requestMeta);

    const recentTurns = history.slice(-3).map((entry) => ({
      question: entry.query,
      ...(entry.sqlResult?.summary
        ? {
            answer: entry.sqlResult.summary,
            ...(entry.sqlResult.sql ? { sql: entry.sqlResult.sql } : {}),
          }
        : entry.result?.answer
          ? { answer: entry.result.answer }
          : entry.result?.error
            ? { error: entry.result.error }
            : {}),
    }));

    if (!recap) {
      setDrafts((current) => ({ ...current, [conversationId]: "" }));
      setQuery("");
    }
    let targetConversationId = conversationId;
    pendingBuffersRef.current.set(targetConversationId, "");
    setPendingRuns((current) => ({
      ...current,
      [targetConversationId]: {
        ...question,
        database: recap ? undefined : database,
        branching: Boolean(sourceTurnId),
        conversationId: targetConversationId,
        stage: recap ? "Reviewing this chat" : "Starting your search",
      },
    }));

    const steps = [];
    const wireScope = Object.fromEntries(Object.entries(settings.scope).filter(([, value]) =>
      Array.isArray(value) ? value.length > 0 : Boolean(value)));
    const streamOptions = {
      ...(bootstrap && { settings: {
        modelId: settings.modelId || undefined, thinking: settings.thinking,
        sourceScope: wireScope,
      } }),
      signal: controller.signal,
      research: !recap && research && !database,
      onEvent(kind, data) {
        if (controller.signal.aborted) return;
        if (kind === "progress") {
          const label = ({
            searching: "Searched permitted documents", reranking: "Ranked relevant passages",
            generating: "Generated answer", research_plan: "Planned research", research_search: "Searched a research step",
            recapping: "Summarizing this chat",
          })[data] || "Checked documents";
          if (!steps.includes(label)) steps.push(label);
          setPendingRuns((current) =>
            current[targetConversationId]
              ? { ...current, [targetConversationId]: { ...current[targetConversationId], stage: label } }
              : current
          );
        } else if (kind === "token") {
          const nextBuf = (pendingBuffersRef.current.get(targetConversationId) || "") + data;
          pendingBuffersRef.current.set(targetConversationId, nextBuf);
          if (activeConversationIdRef.current === targetConversationId) {
            if (pendingText.current) pendingText.current.textContent = nextBuf;
            if (autoScroll && !scrollQueued.current) {
              scrollQueued.current = true;
              requestAnimationFrame(() => {
                scrollQueued.current = false;
                latestMessageRef.current?.scrollIntoView({ block: "end" });
              });
            }
          }
        }
      },
    };
    let answerSaved = false;
    try {
      if (sourceTurnId) {
        const branched = await branchConversation(conversationId, sourceTurnId, { signal: controller.signal });
        requestMeta.branched = true;
        const oldConversationId = targetConversationId;
        targetConversationId = branched.conversation.id;
        requestMeta.conversationId = targetConversationId;
        activeRequestsRef.current.delete(oldConversationId);
        activeRequestsRef.current.set(targetConversationId, requestMeta);
        pendingBuffersRef.current.set(targetConversationId, pendingBuffersRef.current.get(oldConversationId) || "");
        pendingBuffersRef.current.delete(oldConversationId);
        setSearchParams({ thread: targetConversationId }, { replace: true });
        setConversations((items) => [{ ...branched.conversation, _count: { answers: 0 } }, ...items]);
        if (activeConversationIdRef.current === oldConversationId) {
          activeConversationIdRef.current = targetConversationId;
          setConversationId(targetConversationId);
        }
        setPendingRuns((current) => {
          const entry = current[oldConversationId];
          const next = { ...current };
          delete next[oldConversationId];
          if (entry) next[targetConversationId] = { ...entry, conversationId: targetConversationId };
          return next;
        });
        setBranchSourceTurnId("");
        const saved = await getAnswerHistory(targetConversationId);
        if (controller.signal.aborted) return;
        if (activeConversationIdRef.current === targetConversationId) {
          setHistory(saved.entries.map(mapHistoryEntry));
        }
        setConversations((items) =>
          items.map((item) =>
            item.id === targetConversationId
              ? { ...item, _count: { answers: saved.entries.length } }
              : item
          )
        );
      }
      if (!recap && autoRoute) {
        setPendingRuns((current) =>
          current[targetConversationId]
            ? {
                ...current,
                [targetConversationId]: {
                  ...current[targetConversationId],
                  database,
                  autoRoute: true,
                  conversationId: targetConversationId,
                  stage: "Choosing a source",
                },
              }
            : current
        );
        const { route } = await classifyQuestionRoute(question.query, {
          signal: controller.signal,
          conversationHistory: recentTurns,
        });
        if (controller.signal.aborted) return;
        if (route === "documents") {
          const result = await askQuestion(question.query, question.id, targetConversationId, verifyClaim, streamOptions);
          if (controller.signal.aborted) return;
          answerSaved = true;
          appendHistory(targetConversationId, { ...question, id: result.history_id || question.id, result: { ...result, steps } });
        } else if (route === "sql") {
          const sqlResult = await askSql(question.query, database.id, targetConversationId, {
            signal: controller.signal,
            conversationHistory: recentTurns,
          });
          if (controller.signal.aborted) return;
          answerSaved = true;
          appendHistory(targetConversationId, {
            ...question,
            id: sqlResult.history_id || question.id,
            sourceName: database.name,
            sqlResult,
          });
        } else {
          const [documents, sql] = await Promise.allSettled([
            askQuestion(question.query, question.id, targetConversationId, verifyClaim, streamOptions),
            askSql(question.query, database.id, targetConversationId, {
              signal: controller.signal,
              conversationHistory: recentTurns,
            }),
          ]);
          if (controller.signal.aborted) return;
          answerSaved = documents.status === "fulfilled" || sql.status === "fulfilled";
          appendHistory(targetConversationId, {
            ...question,
            sourceName: `Documents and ${database.name}`,
            mixedResult: {
              documents:
                documents.status === "fulfilled"
                  ? { ...documents.value, steps }
                  : { error: documents.reason?.message || "Document search failed." },
              sql:
                sql.status === "fulfilled"
                  ? sql.value
                  : { error: sqlErrorMessage(sql.reason || {}) },
            },
          });
        }
      } else if (!recap && database) {
        const sqlResult = await askSql(question.query, database.id, targetConversationId, {
          signal: controller.signal,
          conversationHistory: recentTurns,
        });
        if (controller.signal.aborted) return;
        answerSaved = true;
        appendHistory(targetConversationId, {
          ...question,
          id: sqlResult.history_id || question.id,
          sourceName: database.name,
          sqlResult,
        });
      } else {
        const result = await askQuestion(question.query, question.id, targetConversationId, !recap && verifyClaim, streamOptions);
        if (controller.signal.aborted) return;
        answerSaved = true;
        appendHistory(targetConversationId, { ...question, id: result.history_id || question.id, result: { ...result, steps } });
      }
    } catch (err) {
      if (controller.signal.aborted || err?.name === "AbortError") {
        return;
      }
      const error = !recap && database ? sqlErrorMessage(err) : err.message;
      appendHistory(targetConversationId, {
        ...question,
        sourceName: recap ? "Chat recap" : database?.name,
        result: { error },
      });
    } finally {
      if (activeRequestsRef.current.get(targetConversationId) === requestMeta) {
        activeRequestsRef.current.delete(targetConversationId);
      }
      if (answerSaved) {
        setConversations((items) =>
          items.map((item) =>
            item.id === targetConversationId
              ? { ...item, _count: { answers: (item._count?.answers || 0) + 1 } }
              : item
          )
        );
      }
      pendingBuffersRef.current.delete(targetConversationId);
      setPendingRuns((current) => {
        if (current[targetConversationId]?.id !== question.id) return current;
        const next = { ...current };
        delete next[targetConversationId];
        return next;
      });
    }
  }

  const retryHistory = useCallback(async () => {
    if (!conversationId) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const selected = conversations.find(({ id }) => id === conversationId);
      if (selected?.shared) {
        const shared = await getSharedConversation(conversationId);
        setHistory(mapSharedTurns(shared.turns));
      } else {
        const saved = await getAnswerHistory(conversationId);
        setHistory(saved.entries.map(mapHistoryEntry));
      }
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setHistoryLoading(false);
    }
  }, [conversationId, conversations]);

  const openConversation = useCallback(
    async (id) => {
      if (clearing || id === conversationId) return;
      if (conversationId) setDrafts((current) => ({ ...current, [conversationId]: query }));
      activeConversationIdRef.current = id;
      setConversationId(id);
      setQuery(drafts[id] || "");
      setBranchSourceTurnId("");
      setHistoryLoading(true);
      setHistoryError("");
      setActiveCitation(null);
      try {
        const selected = conversations.find((item) => item.id === id);
        if (selected?.shared) {
          const shared = await getSharedConversation(id);
          if (activeConversationIdRef.current === id) setHistory(mapSharedTurns(shared.turns));
        } else {
          const saved = await getAnswerHistory(id);
          if (activeConversationIdRef.current === id) setHistory(saved.entries.map(mapHistoryEntry));
        }
        if (activeConversationIdRef.current === id) {
          setPreview(null);
          setTextPreview(null);
          setVisualPreview(null);
        }
      } catch (err) {
        if (activeConversationIdRef.current === id) setHistoryError(err.message);
      } finally {
        if (activeConversationIdRef.current === id) setHistoryLoading(false);
      }
    },
    [clearing, conversationId, conversations, drafts, query]
  );

  const newConversation = useCallback(async (projectId) => {
    if (clearing) return;
    const current = conversations.find(({ id }) => id === conversationId);
    if (!projectId && !pending && current && history.length === 0 && !query.trim() && current._count?.answers === 0) {
      setBranchSourceTurnId("");
      setHistory([]);
      setActiveCitation(null);
      textareaRef.current?.focus();
      return;
    }
    setClearing(true);
    setHistoryError("");
    setActiveCitation(null);
    try {
      const created = await createConversation();
      if (projectId) {
        await apiFetch("/api/projects/conversations/" + encodeURIComponent(created.conversation.id), {
          method: "PATCH", body: JSON.stringify({ project_id: projectId }),
        });
        created.conversation.project_id = projectId;
      }
      setConversations((items) => [{ ...created.conversation, _count: { answers: 0 } }, ...items]);
      if (conversationId) setDrafts((items) => ({ ...items, [conversationId]: query }));
      activeConversationIdRef.current = created.conversation.id;
      setConversationId(created.conversation.id);
      setQuery("");
      setBranchSourceTurnId("");
      setHistory([]);
      setSearchParams({ thread: created.conversation.id }, { replace: true });
      textareaRef.current?.focus();
    } catch (err) {
      setHistoryError(err.message);
    } finally {
      setClearing(false);
    }
  }, [clearing, conversationId, conversations, history.length, pending, query, setSearchParams]);

  const startChatAction = useCallback(
    (type, conversation) => {
      if (clearing || pending || !conversation || conversation.shared) return;
      setDialogError("");
      setDialogAction({ type, conversation });
    },
    [clearing, pending]
  );

  async function submitChatAction(value) {
    if (!dialogAction || dialogBusy) return;
    const { type, conversation } = dialogAction;
    setDialogBusy(true);
    setDialogError("");
    try {
      if (type === "rename") {
        const updated = await renameConversation(conversation.id, value.trim());
        setConversations((items) =>
          items.map((item) => (item.id === conversation.id ? { ...item, title: updated.title } : item))
        );
      } else if (type === "share") {
        await shareConversation(conversation.id, value.trim());
        setNotice("Chat shared. Viewers will only see answers whose sources they can access.");
      } else {
        await deleteConversation(conversation.id);
        let remaining = conversations.filter(({ id }) => id !== conversation.id);
        setDrafts((current) => {
          const next = { ...current };
          delete next[conversation.id];
          return next;
        });
        if (conversation.id === conversationId) {
          setActiveCitation(null);
          if (remaining.length) {
            const next = remaining[0];
            activeConversationIdRef.current = next.id;
            setConversationId(next.id);
            setSearchParams({ thread: next.id }, { replace: true });
            setQuery(drafts[next.id] || "");
            const saved = next.shared
              ? await getSharedConversation(next.id)
              : await getAnswerHistory(next.id);
            setHistory(next.shared ? mapSharedTurns(saved.turns) : saved.entries.map(mapHistoryEntry));
          } else {
            const created = await createConversation();
            remaining = [{ ...created.conversation, _count: { answers: 0 } }];
            activeConversationIdRef.current = created.conversation.id;
            setConversationId(created.conversation.id);
            setSearchParams({ thread: created.conversation.id }, { replace: true });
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

  useEffect(() => {
    const requested = searchParams.get("thread");
    const startNew = searchParams.get("new");
    const scopeDoc = searchParams.get("scopeDoc");
    if (scopeDoc && conversationId) {
      setChatSettings((current) => ({ ...current, [conversationId]: {
        modelId: "", thinking: false, ...current[conversationId],
        scope: { documentIds: [scopeDoc] },
      } }));
      setSearchParams({ thread: conversationId }, { replace: true });
    } else if (startNew && !historyLoading) {
      setSearchParams({}, { replace: true });
      newConversation(searchParams.get("project"));
    } else if (requested && conversations.some(({ id }) => id === requested) && requested !== conversationId) {
      openConversation(requested);
    } else if (requested && !historyLoading && !conversations.some(({ id }) => id === requested) && conversationId) {
      setSearchParams({ thread: conversationId }, { replace: true });
    }
  }, [searchParams, conversations, conversationId, setSearchParams, newConversation, openConversation, historyLoading]);

  useEffect(() => {
    function onShortcut(event) {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) {
        if (preview || textPreview || visualPreview) {
          setPreview(null);
          setTextPreview(null);
          setVisualPreview(null);
        } else if (activeCitation) {
          setActiveCitation(null);
        }
      }
    }
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [activeCitation, preview, textPreview, visualPreview]);

  useEffect(() => {
    function onThreadAction(event) {
      const { action, thread } = event.detail || {};
      if (action === "new") newConversation();
      if (["share", "rename", "delete"].includes(action)) startChatAction(action, thread);
    }
    window.addEventListener("ekip:thread-action", onThreadAction);
    return () => window.removeEventListener("ekip:thread-action", onThreadAction);
  }, [newConversation, startChatAction]);

  function openSourceVerification(source, index, allSources, answerId) {
    setActiveCitation({ source, index, allSources, answerId });
  }

  useEffect(() => {
    const refresh = () => {
      apiFetch("/api/projects").then((data) => setProjects(data.projects)).catch(() => {});
    };
    const sync = () => {
      refresh();
      getConversations().then(({ conversations: updated }) => {
        setConversations((previous) => [...updated, ...previous.filter((thread) => thread.shared)]);
        if (conversationId && !updated.some(({ id }) => id === conversationId) && !activeConversation?.shared) newConversation();
      }).catch(() => {});
    };
    window.addEventListener("ekip:threads-refresh", sync);
    return () => window.removeEventListener("ekip:threads-refresh", sync);
  }, [conversationId, newConversation, activeConversation?.shared]);

  useEffect(() => {
    apiFetch("/api/projects").then((data) => setProjects(data.projects)).catch(() => {});
  }, [user.workspace_id]);

  async function exportActive() {
    try {
      const saved = activeConversation?.shared ? await getSharedConversation(conversationId) : await getAnswerHistory(conversationId);
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2)], { type: "application/json" }));
      link.href = url;
      link.download = "ekip-chat.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { setNotice(failure.message); }
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Main Chat Column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {activeConversation && <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line px-4">
          <div className="min-w-0 truncate text-sm"><span className="text-muted">{project ? project.name + " / " : ""}</span>{activeConversation.title}</div>
          <div className="flex items-center gap-2">
            {!activeConversation.shared && <button type="button" title="Share" aria-label="Share chat"
              className="flex min-h-9 items-center gap-2 rounded-lg px-2 hover:bg-subtle"
              onClick={() => startChatAction("share", activeConversation)}><Share2 size={15} /> <span className="hidden sm:inline">Share</span></button>}
            <button type="button" aria-label="Chat actions" className="inline-flex size-9 items-center justify-center rounded-lg hover:bg-subtle"
              onClick={(event) => setChatMenu(event.currentTarget)}><Ellipsis size={18} /></button>
            {chatMenu && <PopoverMenu label="Chat actions" anchor={chatMenu} onClose={() => setChatMenu(null)} items={[
              { label: "Export", run: exportActive },
              { label: "View sources", disabled: !history.some((item) => item.result?.sources?.length), run: () => {
                const message = history.findLast((item) => item.result?.sources?.length);
                const sources = message?.result.sources;
                if (sources?.length) openSourceVerification(sources[0], sources[0].source_num || 1, sources, message.id);
              } },
              ...(!activeConversation.shared ? [{ label: "Delete", run: () => startChatAction("delete", activeConversation) }] : []),
            ]} />}
          </div>
        </div>}
        {/* Scrollable Messages */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            {activeConversation?.shared && (
              <div className="flex items-center justify-between border-b border-line pb-3">
                <Badge tone="neutral">
                  <Users className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  Shared thread
                </Badge>
              </div>
            )}

            {historyLoading && (
              <div role="status" className="flex items-center gap-2 py-8 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                <span>Loading conversation…</span>
              </div>
            )}

            {historyError && (
              <StatusBanner
                tone="error"
                title="Couldn’t load conversation"
                message={historyError}
                onRetry={retryHistory}
                onDismiss={() => setHistoryError("")}
              />
            )}

            {notice && (
              <StatusBanner
                tone="success"
                message={notice}
                onDismiss={() => setNotice("")}
              />
            )}

            {!historyLoading && !historyError && history.length === 0 && (
              <div className="mx-auto mt-[10vh] flex max-w-lg flex-col items-center text-center">
                <div className="mb-4 grid size-10 place-items-center rounded-xl border border-line bg-surface text-content shadow-xs">
                  <Sparkles className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <h1 className="font-display text-[30px] font-semibold tracking-tight text-content">
                  What would you like to know?
                </h1>
                <p className="mt-1.5 text-sm text-secondary">
                  Search your organization?s knowledge.
                </p>
                {searchParams.get("demo") === "1" && <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => {
                        updateQuery(starter);
                        textareaRef.current?.focus();
                      }}
                      className="rounded-lg border border-line bg-surface px-3 py-2 text-xs text-secondary transition-colors hover:border-control hover:bg-subtle hover:text-content"
                    >
                      {starter}
                    </button>
                  ))}
                </div>}
              </div>
            )}

            {history.map((entry) => {
              const isSql = "sqlResult" in entry || "legacySqlAnswer" in entry;
              return (
                <FadeIn key={entry.id} className="flex min-w-0 flex-col gap-3">
                  {/* User Message Bubble */}
                  <div className="max-w-[85%] self-end rounded-xl bg-subtle px-4 py-3">
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                        {entry.result?.pipeline === "chat" || entry.sqlResult?.pipeline === "chat" ? "Chat" : entry.sourceName ??
                          (isSql ? "SQL" : entry.result?.pipeline === "conversation" ? "Chat recap"
                            : entry.result?.claim_status ? "Claim check" : "Documents")}
                      </span>
                      {!isSql && entry.result && !entry.result.error && (
                        <button
                          type="button"
                          disabled={Boolean(pending) || clearing}
                          onClick={() => {
                            setBranchSourceTurnId(entry.id);
                            setQuery(entry.query);
                            textareaRef.current?.focus();
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-content disabled:opacity-40"
                        >
                          <GitBranch className="size-3" strokeWidth={1.75} aria-hidden="true" />
                          Branch
                        </button>
                      )}
                    </div>
                    <p className="text-sm font-medium whitespace-pre-line wrap-anywhere text-content">
                      {entry.query}
                    </p>
                  </div>

                  {/* Assistant / SQL Response */}
                  {"sqlResult" in entry ? (
                    <SqlAnswerResult result={entry.sqlResult} />
                  ) : "legacySqlAnswer" in entry ? (
                    <>
                      <AnswerResult result={entry.legacySqlAnswer} />
                      <StatusBanner
                        tone="info"
                        message="Rows weren't saved for this earlier database answer. Ask again to load its results."
                      />
                    </>
                  ) : entry.mixedResult ? (
                    <div className="flex flex-col gap-3">
                      {entry.mixedResult.documents.error ? (
                        <StatusBanner
                          tone="error"
                          title="Document search failed"
                          message={entry.mixedResult.documents.error}
                          onRetry={!pending && !activeConversation?.shared ? () => runQuery(entry.query) : undefined}
                        />
                      ) : (
                        <AnswerResult
                          result={entry.mixedResult.documents}
                          question={entry.query}
                          selectedSourceId={activeCitation?.source?.id}
                          onSelectSource={openSourceVerification}
                          onPreview={(documentId, filename, page, versionNumber) => {
                            setPreview({ documentId, filename, page, versionNumber });
                          }}
                          onTextPreview={(filename, page, excerpt) => {
                            setTextPreview({ filename, page, excerpt });
                          }}
                          onVisualPreview={(citation) => {
                            setVisualPreview(citation);
                          }}
                        />
                      )}
                      {entry.mixedResult.sql.error ? (
                        <StatusBanner
                          tone="error"
                          title="Database query failed"
                          message={entry.mixedResult.sql.error}
                          onRetry={!pending && !activeConversation?.shared ? () => runQuery(entry.query) : undefined}
                        />
                      ) : (
                        <SqlAnswerResult result={entry.mixedResult.sql} />
                      )}
                    </div>
                  ) : entry.result.error ? (
                    <StatusBanner tone="error" message={entry.result.error}
                      onRetry={!pending && !activeConversation?.shared ? () => runQuery(entry.query) : undefined} />
                  ) : (
                    <AnswerResult
                      result={entry.result}
                      question={entry.query}
                      historyId={entry.id}
                      showSteps={bootstrap?.preferences.showReasoningSteps !== false}
                      onRegenerate={!activeConversation?.shared && !pending
                        ? () => runQuery(entry.query, { recap: entry.result.pipeline === "conversation" }) : undefined}
                      rating={entry.rating}
                      selectedSourceId={activeCitation?.source?.id}
                      onAskSuggestion={(suggestion) => {
                        updateQuery(suggestion);
                        textareaRef.current?.focus();
                      }}
                      onSelectSource={(source, index, sources) => openSourceVerification(source, index, sources, entry.id)}
                      onPreview={(documentId, filename, page, versionNumber) => {
                        setPreview({ documentId, filename, page, versionNumber });
                      }}
                      onTextPreview={(filename, page, excerpt) => {
                        setTextPreview({ filename, page, excerpt });
                      }}
                      onVisualPreview={(citation) => {
                        setVisualPreview(citation);
                      }}
                    />
                  )}
                </FadeIn>
              );
            })}

            {pending && pending.conversationId === conversationId && (
              <FadeIn
                className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-4"
                aria-live="polite"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium whitespace-pre-line wrap-anywhere text-content">
                    {pending.query}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs text-secondary">
                  <Loader2 className="size-3.5 animate-spin text-accent" strokeWidth={2} aria-hidden="true" />
                  <span>{pending.database && !pending.autoRoute ? "Running SQL query…" : processingStage}</span>
                </div>
                <div ref={(element) => {
                  pendingText.current = element;
                  if (element) element.textContent = pendingBuffersRef.current.get(conversationId) || "";
                }} className="prose-response whitespace-pre-wrap wrap-anywhere text-content" />
              </FadeIn>
            )}

            <div ref={latestMessageRef} className="h-4" aria-hidden="true" />
          </div>
        </div>

        {/* Unified Command Composer */}
        <div className="shrink-0 border-t border-line bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            {sourceError && (
              <StatusBanner
                tone="error"
                message={sourceError}
                onRetry={loadDataSources}
                onDismiss={() => setSourceError("")}
              />
            )}

            {effectiveModel?.external && <p className="text-xs text-secondary">
              {effectiveModel.allowRestrictedDocs ? "This model receives permitted excerpts from your workspace documents."
                : "Choose a local model to search workspace documents."}
            </p>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runQuery();
              }}
              className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 focus-within:border-control focus-within:ring-1 focus-within:ring-focus"
            >
              {branchSourceTurnId && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-rail px-3 py-1.5 text-xs text-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="size-3.5 text-accent" strokeWidth={1.75} aria-hidden="true" />
                    Asking will branch from this turn. The original thread stays intact.
                  </span>
                  <button
                    type="button"
                    className="font-medium text-content hover:underline"
                    onClick={() => setBranchSourceTurnId("")}
                  >
                    Cancel
                  </button>
                </div>
              )}

              <textarea
                ref={textareaRef}
                aria-label={verifyClaim && !database ? "Claim to verify" : "Ask your company documents or query PostgreSQL"}
                rows={1}
                value={query}
                onChange={(e) => updateQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    const exact = slashCommands.find(
                      (item) => promptCommand(item.name).toLowerCase() === query.toLowerCase()
                    );
                    if (exact) {
                      e.preventDefault();
                      applyPrompt(exact);
                      return;
                    }
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask your company documents or query PostgreSQL..."
                className="max-h-42 min-h-[2.25rem] w-full resize-none border-0 bg-transparent px-1 py-1 text-sm leading-6 text-content outline-none placeholder:text-muted focus:ring-0"
              />

              {slashCommands.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Saved prompt commands"
                  className="max-h-48 overflow-y-auto rounded-lg border border-line bg-rail p-1"
                >
                  {slashCommands.map((prompt) => (
                    <button
                      key={prompt.id}
                      type="button"
                      role="option"
                      aria-selected="false"
                      className="flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-xs transition-colors hover:bg-subtle"
                      onClick={() => applyPrompt(prompt)}
                    >
                      <span className="truncate font-mono text-accent">{promptCommand(prompt.name)}</span>
                      <span className="truncate text-secondary">{prompt.name}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <ComposerControls state={settings} update={updateSettings} model={effectiveModel}
                  mode={autoRoute ? "auto" : database ? "sql" : research ? "research" : "documents"} setMode={setMode}
                  canSearchDocuments={canSearchDocuments} dataSources={dataSources} database={database}
                  sourceId={sourceId} setSourceId={setSourceId} pending={Boolean(pending)} verifyClaim={verifyClaim}
                  toggleClaim={(checked) => { setVerifyClaim(checked); if (checked) setResearch(false); }} />
                <div className="flex items-center gap-2">
                  {canSearchDocuments && canQueryData && !sourceError && dataSources.length === 0 && loadingSources && (
                    <span role="status" className="text-[11px] text-muted">
                      Syncing DBs…
                    </span>
                  )}
                  {pending ? (
                    <button
                      type="button"
                      onClick={stopQuery}
                      aria-label="Stop generating"
                      title="Stop and edit prompt"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--cta-bg)] px-2.5 text-xs font-semibold text-[var(--cta-text)] transition-colors hover:bg-[var(--cta-hover)]"
                    >
                      <Square className="size-3 fill-current" strokeWidth={2} aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      aria-label="Send question"
                      disabled={!canSubmit}
                      className="inline-flex size-9 items-center justify-center rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] transition-colors enabled:hover:bg-[var(--cta-hover)] disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowUp className="size-4" strokeWidth={2} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Right-Side Source Verification Drawer (360px) */}
      {activeCitation && (
        <SourceVerificationDrawer
          citation={activeCitation}
          onSelectSource={(source, index) =>
            setActiveCitation((current) =>
              current ? { ...current, source, index } : null
            )
          }
          onClose={() => setActiveCitation(null)}
          onExpandPdf={(documentId, filename, page, versionNumber) =>
            setPreview({ documentId, filename, page, versionNumber })
          }
          onExpandVisual={(citation) => setVisualPreview(citation)}
        />
      )}

      {/* Optional Full-Screen Expand Modals */}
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
    </div>
  );
}
