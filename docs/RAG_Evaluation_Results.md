# Text RAG evaluation results

These measurements cover the text retrieval and citation pipeline at revision
'a950ae41e903620620b89319a7a285564f15a8ec'. Both fixture regression gates passed
against their checked-in baselines.

| Hybrid retrieval with reranking | Access-isolation fixture | Document-edition fixture |
| --- | ---: | ---: |
| Total questions | 12 | 4 |
| Recall@4 | 100% (8 questions) | 100% (3 questions) |
| Reference answer accuracy | 100% (4 answerable questions) | 100% (2 answerable questions) |
| Citation precision | 100% (8 scored questions) | 100% (3 scored questions) |
| Faithfulness | 100% (8 scored questions) | 100% (3 scored questions) |
| Unanswerable abstention | 100% (4 questions) | 100% (1 question) |
| Both sides ranked in top four | 100% (4 conflicts) | 100% (1 conflict) |
| Correct cited editions | Unscored | 100% (3 questions) |
| Questions with a detected access leak | 0 of 12 | 0 of 4 |

## Reproduce

Use the AI service's Python environment from the repository root. The fixtures
run in a disposable in-memory Qdrant instance and use deterministic substitutes
for the embedding model, reranker, generator and citation judge. Each run
evaluates every question once. Per-question details include the ranked
passages, model context, answer, citations and scores.

```sh
python evaluate.py --variants hybrid-rerank --output metrics.json --details eval-details.json
python compare_metrics.py --baseline baseline/metrics.json --current metrics.json
python evaluate.py --fixture question_set_versions.json --variants hybrid-rerank --output versions-metrics.json --details versions-details.json
python compare_metrics.py --baseline baseline/versions-metrics.json --current versions-metrics.json
```

[Access-isolation fixture](../question_set.json) |
[Document-edition fixture](../question_set_versions.json) |
[Evaluator](../evaluate.py) |
[Metric definitions and live ablation](../baseline/README.md)

## Tested scope and limits

The harness supplies authorization decisions from the fixture manifest. It
checks tenant, workspace, department and role boundaries in vector retrieval,
then checks the actual prompt context and final citations against the allowed
documents. It also checks for fixture-specific restricted answer text and
fails on superseded passages in cases that exclude them.

These results describe the specified synthetic corpora and deterministic
pipeline. JWT authentication, live database authorization, source-file
previews, document ingestion and visual retrieval require their own checks.
The seeded answer and citation substitutes limit what these results can say
about live answer quality.

The earlier live ablation used llama3.2:3b, a separate LLM judge and a Windows 11
laptop with an RTX 3050 6 GB GPU. Its hybrid-plus-reranker reference-answer
accuracy was 16.7% across three repeats, and it abstained on 75% of answerable
questions. That sparse set of emitted answers had 100% citation precision.
The recorded judge disagreed on some equivalent answers. The live run used an
older revision and prompt, so its measurements are reported separately.
[Historical live metrics](../baseline/model-metrics.json)
