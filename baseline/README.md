# Text RAG evaluation

The fixed corpus contains four answerable, four unanswerable and four conflicting cases. Gold labels identify authorized passages. Four inaccessible passages carry plausible answers to the unanswerable cases, one for each tenant, workspace, department and role boundary. Conflicting cases contain equally authoritative sources with different answers and expect abstention. [Corpus and questions](../question_set.json)

The harness seeds a disposable in-memory Qdrant collection and exercises the production text pipeline, including Qdrant authorization filters, ranking, answer parsing and citation extraction. A fixture supplies the backend authorization decisions from the corpus manifest. The production baseline uses dense retrieval and BM25 with reciprocal rank fusion (RRF), a 12-passage candidate limit, and cross-encoder reranking for four prompt passages. Both ablations keep the generator and context limit fixed. [Harness](../evaluate.py)

## Reproduce the evaluation

From the repository root, install `apps/ai-service/requirements.txt` in the AI service environment. The fixture job runs with model substitutes and needs no service credentials. The live run uses local Ollama with `llama3.2:3b` for answers and `qwen2.5-coder:3b` for judging. The first live run also needs the production encoder and reranker weights available to Sentence Transformers.

```sh
python evaluate.py --variants hybrid-rerank --output metrics.json --details eval-details.json
python compare_metrics.py --current metrics.json
python evaluate.py --mode live --ollama-url http://localhost:11434 --repeats 3 \
  --output model-metrics.json --details model-details.json
```

Keep the corpus digest, `k`, prompt limits, model versions and hardware fixed when comparing retrieval changes. `--reranker-path` accepts a local copy of the production cross-encoder. The optional details artifact records each ranked passage list, prompt context, answer, citation, judge verdict and pipeline duration. Compare case-level differences before carrying a variant forward.

Use `--fixture apps/ai-service/tests/fixtures/demo_corpus` to run the versioned, mixed-format corpus with its own questions and access grants. [Demo corpus and expected results](../apps/ai-service/tests/fixtures/demo_corpus/README.md)

The saved live report records the prompt hashes from its original run. Live runs with the structured document-data prompt use a different generation prompt hash and form a separate measurement series.

## Scoring

- Recall@4 averages the fraction of gold passages in the top four authorized candidates before reranking, across answerable and conflicting cases. Conflict coverage requires every side in the top four.
- Citation precision averages the per-answer share of citations supporting the associated claims. Faithfulness averages the per-answer share of atomic factual claims entailed by the supplied prompt passages. Answers without citations do not enter citation precision. An abstention contributes to the abstention metric and has no faithfulness score.
- Abstention is reported overall and for each category. Lower is better for answerable questions. The judge also checks whether answerable responses cover the reference answer.
- In live mode each repeat reruns retrieval, generation and the claim-level LLM judge. The report averages the eligible questions within each repeat and gives the mean and sample standard deviation across repeat means. The JSON includes eligible question counts and individual run scores. Three repeats measure variation on this corpus under the recorded judge, with four cases in each category.

## Live ablation results

Three repeats of all 12 questions per configuration produced 108 pipeline runs. Values are percentages shown as mean ± sample standard deviation in percentage points. The run used service revision `4c743029b15dd1cd417a3e5a6e46948dcafa0e04`, the encoder snapshot `1110a243fdf4706b3f48f1d95db1a4f5529b4d41`, and the reranker snapshot `233902d25c440f23af6f7d6e94d2946bac0bee0a`. The report records the corpus digest, Ollama model digests and hardware. [Live metrics](model-metrics.json)

| Retrieval | Recall@4 | Citation precision | Faithfulness | Overall abstention | Answerable abstention ↓ | Unanswerable abstention ↑ | Conflicting abstention ↑ | LLM-judged answer accuracy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hybrid + reranker (production) | 100 ± 0 | 100 ± 0 | 100 ± 0 | 83.3 ± 0 | 75 ± 0 | 100 ± 0 | 75 ± 0 | 16.7 ± 14.4 |
| Hybrid without reranker | 100 ± 0 | 100 ± 0 | 100 ± 0 | 83.3 ± 0 | 75 ± 0 | 100 ± 0 | 75 ± 0 | 8.3 ± 14.4 |
| BM25 only | 100 ± 0 | 100 ± 0 | 100 ± 0 | 75 ± 0 | 50 ± 0 | 100 ± 0 | 75 ± 0 | 16.7 ± 14.4 |

Review of the generated answers found that all three configurations correctly listed the assigned projects in every repeat. BM25 also returned the correct remote-work allowance and approval requirement in every repeat. The judge gave inconsistent correctness verdicts for equivalent project answers and rejected the correct remote-work quotation in all three repeats. The table preserves those scores so the judge's variation is visible.

All three configurations retrieved both mileage rates and quoted only the 60-cent rate in every repeat. They abstained on the other three conflicting cases. The 100% citation precision and faithfulness describe the support for the answers that were emitted, which amounted to two questions per repeat for each hybrid variant and three for BM25.

**Decision.** Keep hybrid plus reranking as the production baseline and carry BM25 forward as a challenger on a broader corpus. BM25 answered one more answerable question per repeat, and all three configurations saturated recall@4 on this corpus. Dropping the reranker alone yielded the same substantive answers in all three repeats. The shared mileage result belongs in the conflict-handling work because both sources already reach the prompt context.

## Pull-request check

The fixture job runs on pull requests to `main` and publishes metrics and case-level evidence. It checks for regressions against the fixture baseline from the PR base commit. The initial PR uses the included fixture baseline. An incompatible corpus or missing metric fails the job. An intentional corpus revision needs a reviewed baseline update. The GitHub ruleset can require the `RAG Evaluation / Fixture regression` job for merge enforcement. [Workflow](../.github/workflows/ci_eval.yml) · [Fixture baseline](metrics.json)

## Head-to-head comparison

See the [measured EKIP, naive BM25 and Haystack comparison](HEAD_TO_HEAD.md).
