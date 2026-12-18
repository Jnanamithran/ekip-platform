# Confidence threshold calibration

Run the labeled demo-corpus calibration from `apps/ai-service`:

```powershell
python -m benchmarks.evaluate_confidence_thresholds --output benchmarks/results/confidence-thresholds.json
```

The evaluator loads only passages available to the fixture viewer. It treats
answerable and conflicting questions as supported retrieval, and unanswerable
questions as unsupported. It sweeps top reranker score and top-two margin
thresholds. The recorded operating point is `6.62` and `0.19`.

On this 11-question synthetic set, those thresholds classified all six
supported cases and all five unsupported cases correctly. This small fixture
is a calibration smoke set, not a general accuracy estimate. Reranker
confidence is combined with the generator's exact-quote support check; a
confident score alone never authorizes an answer.

The answer pipeline permits one query rewrite and one retrieval retry. It
retries on low retrieval confidence or when generated evidence fails the
support check. If the retry remains low-confidence or unsupported, it returns
the explicit unable-to-answer response. Set both threshold environment
variables together when tuning.
