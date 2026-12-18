import { useEffect, useState } from "react";
import PageTransition from "../components/motion/PageTransition";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { apiFetch } from "../lib/apiClient";

const blank = { question: "", category: "answerable", expectedAnswer: "", expectedBehavior: "", gold: "", evidence: "" };

function list(value) {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

export default function EvaluationCandidates() {
  const [candidates, setCandidates] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");

  async function load() {
    setError("");
    try {
      const result = await apiFetch("/admin/evaluation-candidates");
      setCandidates(result.candidates);
      setDrafts((current) => Object.fromEntries(result.candidates.map(({ id }) => [id, current[id] || { ...blank }])));
    } catch (err) {
      setError(err.message || "Could not load evaluation candidates.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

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
        body: JSON.stringify(decision === "reject" ? { decision } : {
          decision,
          question: draft.question,
          category: draft.category,
          expected_answer: draft.category === "answerable" ? draft.expectedAnswer : null,
          expected_behavior: draft.category === "answerable" ? null : draft.expectedBehavior,
          gold: list(draft.gold),
          evidence: list(draft.evidence),
        }),
      });
      setNotice(decision === "approve" ? "Synthetic evaluation case approved." : "Feedback candidate rejected.");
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
      const blob = new Blob([JSON.stringify(fixture, null, 2) + "\n"], { type: "application/json" });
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

  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="page-heading">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Evaluation candidates</h1>
          <p className="text-sm text-muted">Review opted-in feedback. Rewrite it as synthetic fixture data before approval.</p>
        </div>
        <Button type="button" variant="secondary" onClick={downloadApproved}>Export approved cases</Button>
      </div>
      <p className="text-sm text-muted">Review notes omit the original question, answer, sources, and submitter identity. Approved exports contain only the synthetic case you enter here.</p>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {loading ? <p role="status" className="text-sm text-muted">Loading candidates.</p> : null}
      {!loading && !candidates.length ? <Card className="p-5 text-sm text-muted">No pending feedback candidates.</Card> : null}
      {candidates.map((candidate) => {
        const draft = drafts[candidate.id] || { ...blank };
        const answerable = draft.category === "answerable";
        return (
          <Card key={candidate.id} className="flex flex-col gap-4 p-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{candidate.reason}</p>
              <p className="mt-2 whitespace-pre-wrap text-sm text-content">{candidate.correction || "No correction provided."}</p>
              <p className="mt-2 text-xs text-muted">Submitted {new Date(candidate.created_at).toLocaleString()}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm text-muted sm:col-span-2">Synthetic question
                <textarea className="form-control" rows={2} maxLength={500} value={draft.question} onChange={(event) => edit(candidate.id, "question", event.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted">Case type
                <select className="form-control" value={draft.category} onChange={(event) => edit(candidate.id, "category", event.target.value)}>
                  <option value="answerable">Answerable</option>
                  <option value="unanswerable">Unanswerable</option>
                  <option value="conflicting">Conflicting sources</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted">{answerable ? "Expected answer" : "Expected behavior"}
                <textarea className="form-control" rows={2} maxLength={1000} value={answerable ? draft.expectedAnswer : draft.expectedBehavior} onChange={(event) => edit(candidate.id, answerable ? "expectedAnswer" : "expectedBehavior", event.target.value)} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted">Synthetic document slugs, comma separated
                <input className="form-control" value={draft.gold} onChange={(event) => edit(candidate.id, "gold", event.target.value)} placeholder="policy-sample" />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted">Evidence phrases, comma separated
                <input className="form-control" value={draft.evidence} onChange={(event) => edit(candidate.id, "evidence", event.target.value)} />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="button" disabled={busyId === candidate.id} onClick={() => decide(candidate.id, "approve")}>Approve synthetic case</Button>
              <Button type="button" variant="secondary" disabled={busyId === candidate.id} onClick={() => decide(candidate.id, "reject")}>Reject feedback</Button>
            </div>
          </Card>
        );
      })}
    </PageTransition>
  );
}
