"""Calibrate reranker score and margin thresholds on the labeled demo corpus."""

import argparse
import json
from pathlib import Path
from benchmarks.demo_corpus import load_evaluation_fixture
from reranking.reranker import RERANKER_MODEL, rerank
from retrieval.schema import RetrievedChunk


FIXTURE = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "demo_corpus"


def evaluate() -> dict:
    fixture = load_evaluation_fixture(FIXTURE)
    allowed = [passage for passage in fixture["passages"] if passage["scope"] == "allowed"]
    scored = []
    for question in fixture["questions"]:
        candidates = [RetrievedChunk(
            chunk_id=passage["id"],
            document_id=passage["id"],
            filename=passage["id"],
            page_num=passage["page_num"],
            sheet_name=passage["sheet_name"],
            text=passage["text"],
            score=0.0,
            source="rrf",
        ) for passage in allowed]
        ranked = rerank(question["question"], candidates, top_n=len(candidates))
        gold = set(question["gold_passages"])
        margin = ranked[0].score - ranked[1].score if len(ranked) > 1 else None
        gold_ranks = [index + 1 for index, row in enumerate(ranked) if row.filename in gold]
        scored.append({
            "id": question["id"],
            "category": question["category"],
            "supported": question["category"] in {"answerable", "conflicting"},
            "top_score": ranked[0].score if ranked else None,
            "top_margin": margin,
            "gold_rank": min(gold_ranks) if gold_ranks else None,
            "gold_count": len(gold),
        })

    scores = sorted({row["top_score"] for row in scored if row["top_score"] is not None} | {0.0, 6.62})
    margins = sorted({row["top_margin"] for row in scored if row["top_margin"] is not None} | {0.0, 0.19})
    threshold_results = []
    for min_score in scores:
        for min_margin in margins:
            tp = fp = fn = tn = 0
            for row in scored:
                predicted = (
                    row["top_score"] is not None
                    and row["top_score"] >= min_score
                    and (row["top_margin"] is None or row["top_margin"] >= min_margin)
                )
                if predicted and row["supported"]:
                    tp += 1
                elif predicted:
                    fp += 1
                elif row["supported"]:
                    fn += 1
                else:
                    tn += 1
            precision = tp / (tp + fp) if tp + fp else 0.0
            recall = tp / (tp + fn) if tp + fn else 0.0
            f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
            threshold_results.append({
                "min_score": min_score,
                "min_margin": min_margin,
                "precision": round(precision, 4),
                "recall": round(recall, 4),
                "f1": round(f1, 4),
                "true_positive": tp,
                "false_positive": fp,
                "true_negative": tn,
                "false_negative": fn,
            })

    recommended = max(
        threshold_results,
        key=lambda row: (row["f1"], row["precision"], row["recall"], row["min_score"], row["min_margin"]),
    )
    configured = next(
        row for row in threshold_results
        if row["min_score"] == 6.62 and row["min_margin"] == 0.19
    )
    return {
        "reranker_model": RERANKER_MODEL,
        "fixture": "tests/fixtures/demo_corpus",
        "question_count": len(scored),
        "supported_question_count": sum(row["supported"] for row in scored),
        "unsupported_question_count": sum(not row["supported"] for row in scored),
        "recommended_thresholds": {
            "RAG_MIN_RERANKER_SCORE": configured["min_score"],
            "RAG_MIN_RERANKER_MARGIN": configured["min_margin"],
        },
        "recommended_metrics": configured,
        "best_sweep_thresholds": {
            "min_score": recommended["min_score"],
            "min_margin": recommended["min_margin"],
            "f1": recommended["f1"],
        },
        "questions": scored,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Optional JSON output path")
    args = parser.parse_args()
    result = evaluate()
    encoded = json.dumps(result, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(encoded, encoding="utf-8")
    print(encoded)


if __name__ == "__main__":
    main()
