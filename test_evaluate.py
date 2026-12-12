from copy import deepcopy
from pathlib import Path

import httpx
import pytest

from compare_metrics import compare, load
from evaluate import fixture_judge, llm_judge, score_case, summarize


def test_recall_counts_gold_passages_only_within_the_rank_cutoff():
    item = {
        "category": "conflicting", "gold_passages": ["a", "b"],
        "ranked": [{"filename": name} for name in ["distractor", "a", "b"]],
        "has_answer": False,
    }
    scores = score_case(item, None, k=2)
    assert scores["recall_at_k"] == 0.5
    assert scores["conflict_both_at_k"] == 0
    assert scores["abstention"] == 1
    assert scores["citation_precision"] is None
    assert score_case(item, None, k=3)["conflict_both_at_k"] == 1


def test_conflict_gate_requires_both_exact_editions():
    item = {
        "category": "conflicting", "gold_passages": ["policy", "memo"], "ranked": [],
        "has_answer": False, "conflict": True,
        "expected_versions": {"policy": 1, "memo": 3},
        "sources": [{"filename": "policy", "version_number": 1}, {"filename": "memo", "version_number": 2}],
    }
    assert score_case(item, None, 4)["conflict_reported"] == 0
    item["sources"][1]["version_number"] = 3
    assert score_case(item, None, 4)["conflict_reported"] == 1


def test_citation_precision_and_claim_faithfulness_have_separate_denominators():
    item = {"category": "answerable", "gold_passages": ["a"], "ranked": [], "has_answer": True}
    judgment = {
        "claims": [{"supported": True}, {"supported": False}, {"supported": False}],
        "citations": [{"supported": True}, {"supported": False}],
        "correct": False,
    }
    scores = score_case(item, judgment, k=4)
    assert scores["recall_at_k"] == 0
    assert scores["citation_precision"] == 0.5
    assert scores["faithfulness"] == pytest.approx(1 / 3)
    assert scores["abstention"] == 0


def test_fixture_judge_accepts_quotes_with_normalized_document_whitespace():
    item = {
        "answer": "“Open Monday through Thursday.” [SOURCE 1]",
        "context": [{"text": "Open Monday through\n\nThursday."}],
        "sources": [{"source_num": 1, "filename": "hours.pdf", "excerpt": "Open Monday through\n\nThursday."}],
        "gold_passages": ["hours.pdf"],
    }
    verdict = fixture_judge(item, 1)
    assert verdict["claims"] == [{"claim": "Open Monday through Thursday.", "supported": True}]
    assert verdict["citations"] == [{"source_num": 1, "supported": True}]


def test_report_spread_uses_per_repeat_means():
    run = [{"category": "answerable", "scores": {"faithfulness": score}} for score in [0, 1]]
    report = summarize([run, run])
    assert report["all"]["faithfulness"] == {
        "mean": 0.5, "std": 0, "per_run": [0.5, 0.5], "sample_counts": [2, 2],
    }
    assert report["conflicting"]["faithfulness"]["mean"] is None


def test_judge_retries_missing_citations_and_rejects_incomplete_runs():
    item = {"id": "q", "question": "When?", "answer": "Friday [SOURCE 1]", "context": [],
            "sources": [{"source_num": 1, "excerpt": "Friday"}]}
    attempts = []

    def missing_citations(request):
        attempts.append(request)
        return httpx.Response(200, json={"message": {"content": '{"claims": [], "citations": {}, "correct": true}'}})

    with httpx.Client(base_url="http://judge.test", transport=httpx.MockTransport(missing_citations)) as client:
        with pytest.raises(ValueError, match="Judge failed validation for q in repeat 1"):
            llm_judge(client, "judge", item, 1)
    assert len(attempts) == 3


def test_gate_fails_when_false_abstention_rises_from_zero():
    baseline = load(Path(__file__).parent / "baseline" / "metrics.json")
    current = deepcopy(baseline)
    baseline_rate = baseline["variants"]["hybrid-rerank"]["answerable"]["abstention"]
    current_rate = current["variants"]["hybrid-rerank"]["answerable"]["abstention"]
    baseline_rate.update(mean=0, per_run=[0])
    current_rate.update(mean=0.25, per_run=[0.25])
    assert compare(baseline, current) == ["answerable/abstention 0.000 -> 0.250"]

    current_rate.update(mean=None, per_run=[None])
    with pytest.raises(ValueError, match="Invalid or missing fixture score"):
        compare(baseline, current)
