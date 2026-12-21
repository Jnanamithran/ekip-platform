import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, Download, ShieldAlert } from "lucide-react";
import PageTransition from "../components/motion/PageTransition";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";
import { apiFetch } from "../lib/apiClient";

const blank = {
  question: "",
  category: "answerable",
  expectedAnswer: "",
  expectedBehavior: "",
  gold: "",
  evidence: "",
};

function list(value) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export default function EvaluationCandidates({ embedded = false }) {
  const [candidates, setCandidates] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await apiFetch("/admin/evaluation-candidates");
      setCandidates(result.candidates);
      setDrafts((current) =>
        Object.fromEntries(result.candidates.map(({ id }) => [id, current[id] || { ...blank }]))
      );
    } catch (err) {
      setError(err.message || "Could not load evaluation candidates.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function edit(id, key, value) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
  }

  async function decide(id, decision) {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const draft = drafts[id];
      await apiFetch(`/admin/evaluation-candidates/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(
          decision === "reject"
            ? { decision }
            : {
                decision,
                question: draft.question,
                category: draft.category,
                expected_answer: draft.category === "answerable" ? draft.expectedAnswer : null,
                expected_behavior: draft.category === "answerable" ? null : draft.expectedBehavior,
                gold: list(draft.gold),
                evidence: list(draft.evidence),
              }
        ),
      });
      setNotice(
        decision === "approve"
          ? "Synthetic evaluation case approved."
          : "Feedback candidate rejected."
      );
      await load();
    } catch (err) {
      setError(err.message || "Could not update this candidate.");
    } finally {
      setBusyId("");
    }
  }

  async function downloadApproved() {
    setError("");
    try {
      const fixture = await apiFetch("/admin/evaluation-candidates/export");
      const blob = new Blob([JSON.stringify(fixture, null, 2) + "\n"], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "feedback-questions.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || "Could not export approved cases.");
    }
  }

  const content = (
    <div className="page-stack max-w-5xl">
      <div
        className={`flex flex-wrap items-start justify-between gap-4 ${
          !embedded ? "border-b border-line pb-4" : ""
        }`}
      >
        {!embedded ? (
          <div className="page-heading">
            <h1 className="text-2xl font-semibold tracking-tight text-content">
              Evaluation candidates
            </h1>
            <p className="text-sm text-secondary">
              Review opted-in feedback. Rewrite it as synthetic fixture data before approval.
            </p>
          </div>
        ) : (
          <p className="text-sm text-secondary">
            Review opted-in feedback and rewrite it as synthetic fixture data before approval.
          </p>
        )}
        <Button type="button" variant="secondary" size="sm" onClick={downloadApproved}>
          <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          Export approved cases
        </Button>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-line bg-rail px-4 py-3 text-xs leading-relaxed text-secondary">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
        <p>
          Review notes omit the original question, answer, sources, and submitter identity. Approved exports contain only the synthetic case entered here.
        </p>
      </div>

      {!loading && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Card className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Pending review
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-content">
              {candidates.length}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Export format
            </p>
            <p className="mt-1.5 font-mono text-sm font-medium text-content">
              feedback-questions.json
            </p>
          </Card>
        </div>
      )}

      {error && (
        <StatusBanner
          tone="error"
          message={error}
          onRetry={load}
          onDismiss={() => setError("")}
        />
      )}
      {notice && (
        <StatusBanner tone="success" message={notice} onDismiss={() => setNotice("")} />
      )}
      {loading && (
        <Card className="p-6 text-sm text-muted" role="status">
          Loading candidates…
        </Card>
      )}
      {!loading && !candidates.length && (
        <Card className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full border border-line bg-rail text-muted">
            <ClipboardCheck className="size-5" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-content">No pending feedback candidates.</p>
          <p className="max-w-sm text-xs text-muted">
            Opted-in feedback items submitted from Ask will appear here for synthetic review.
          </p>
        </Card>
      )}
      {candidates.map((candidate) => {
        const draft = drafts[candidate.id] || { ...blank };
        const answerable = draft.category === "answerable";
        return (
          <Card key={candidate.id} className="overflow-hidden">
            <div className="border-b border-line bg-rail px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone="neutral">{candidate.reason}</Badge>
                <span className="font-mono text-[11px] text-muted">
                  Submitted {new Date(candidate.created_at).toLocaleString()}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-content">
                {candidate.correction || "No correction provided."}
              </p>
            </div>
            <div className="flex flex-col gap-4 p-5">
              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary sm:col-span-2">
                  Synthetic question
                  <textarea
                    className="form-control min-h-18 resize-y"
                    rows={2}
                    maxLength={500}
                    value={draft.question}
                    onChange={(event) => edit(candidate.id, "question", event.target.value)}
                  />
                </label>
                <Select
                  label="Case type"
                  value={draft.category}
                  onChange={(event) => edit(candidate.id, "category", event.target.value)}
                >
                  <option value="answerable">Answerable</option>
                  <option value="unanswerable">Unanswerable</option>
                  <option value="conflicting">Conflicting sources</option>
                </Select>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                  {answerable ? "Expected answer" : "Expected behavior"}
                  <textarea
                    className="form-control min-h-18 resize-y"
                    rows={2}
                    maxLength={1000}
                    value={answerable ? draft.expectedAnswer : draft.expectedBehavior}
                    onChange={(event) =>
                      edit(
                        candidate.id,
                        answerable ? "expectedAnswer" : "expectedBehavior",
                        event.target.value
                      )
                    }
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                  Synthetic document slugs, comma separated
                  <input
                    className="form-control"
                    value={draft.gold}
                    onChange={(event) => edit(candidate.id, "gold", event.target.value)}
                    placeholder="policy-sample"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
                  Evidence phrases, comma separated
                  <input
                    className="form-control"
                    value={draft.evidence}
                    onChange={(event) => edit(candidate.id, "evidence", event.target.value)}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                <Button
                  type="button"
                  size="sm"
                  disabled={busyId === candidate.id}
                  onClick={() => decide(candidate.id, "approve")}
                >
                  Approve synthetic case
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busyId === candidate.id}
                  onClick={() => decide(candidate.id, "reject")}
                >
                  Reject feedback
                </Button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
