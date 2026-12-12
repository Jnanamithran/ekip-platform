#!/usr/bin/env python3
"""Fail a pull request when a deterministic RAG benchmark regresses."""

import argparse
import json
import math
from pathlib import Path
import sys


BASELINE_VARIANT = "hybrid-rerank"
# Direction is positive for metrics where more is better and negative for false abstention.
GATES = {
    ("all", "recall_at_k"): 1,
    ("all", "citation_precision"): 1,
    ("all", "faithfulness"): 1,
    ("answerable", "answer_accuracy"): 1,
    ("answerable", "abstention"): -1,
    ("unanswerable", "abstention"): 1,
    ("conflicting", "abstention"): 1,
    ("conflicting", "conflict_both_at_k"): 1,
}


def load(path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def measure(report, category, metric):
    result = report["variants"][BASELINE_VARIANT][category][metric]
    value = result["mean"]
    scores = result["per_run"]
    counts = result["sample_counts"]
    if (
        len(scores) != 1 or len(counts) != 1
        or type(counts[0]) is not int or counts[0] < 1
        or type(value) not in (float, int) or not math.isfinite(value) or not 0 <= value <= 1
        or scores[0] != value or result["std"] != 0
    ):
        raise ValueError(f"Invalid or missing fixture score for {category}/{metric}")
    return value


def compare(baseline, current):
    config = baseline["config"]
    if config.get("schema") != 1 or config.get("mode") != "fixture" or config.get("repeats") != 1:
        raise ValueError("The gate requires a single-run deterministic fixture baseline")
    if config != current["config"]:
        raise ValueError("Baseline and current fixture configurations differ")

    failures = []
    gates = dict(GATES)
    for category, metric in (("all", "version_evidence_accuracy"), ("conflicting", "conflict_reported")):
        entry = baseline["variants"][BASELINE_VARIANT][category].get(metric)
        if entry and entry["mean"] is not None:
            gates[category, metric] = 1
    for (category, metric), direction in gates.items():
        before = measure(baseline, category, metric)
        after = measure(current, category, metric)
        comparison = f"{category}/{metric} {before:.3f} -> {after:.3f}"
        if (after - before) * direction < -1e-9:
            failures.append(comparison)
        else:
            print(f"PASS {comparison}")
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, default=Path("baseline/metrics.json"))
    parser.add_argument("--current", type=Path, default=Path("metrics.json"))
    args = parser.parse_args()
    try:
        failures = compare(load(args.baseline), load(args.current))
    except (OSError, KeyError, TypeError, ValueError) as exc:
        print(f"Invalid evaluation report: {exc}", file=sys.stderr)
        return 1
    for failure in failures:
        print(f"FAIL {failure}", file=sys.stderr)
    return int(bool(failures))


if __name__ == "__main__":
    sys.exit(main())
