import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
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
      <div className="flex flex-wrap items-start justify-between gap-4">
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

      <p className="text-xs text-muted">
        Review notes omit the original question, answer, sources, and submitter identity. Approved exports contain only the synthetic case entered here.
      </p>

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
      {loading && <p role="status" className="text-sm text-muted">Loading candidates…</p>}
      {!loading && !candidates.length && (
        <Card className="p-5 text-sm text-muted">No pending feedback candidates.</Card>
      )}
      {candidates.map((candidate) => {
        const draft = drafts[candidate.id] || { ...blank };
        const answerable = draft.category === "answerable";
        return (
          <Card key={candidate.id} className="flex flex-col gap-4 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">{candidate.reason}</Badge>
                <span className="font-mono text-[11px] text-muted">
                  Submitted {new Date(candidate.created_at).toLocaleString()}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-content">
                {candidate.correction || "No correction provided."}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary sm:col-span-2">
                Synthetic question
                <textarea
                  className="form-control"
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
                  className="form-control"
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
            <div className="flex gap-2">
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
          </Card>
        );
      })}
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
