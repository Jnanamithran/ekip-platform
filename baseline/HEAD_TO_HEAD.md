# Head-to-head text RAG benchmark

EKIP, a naive BM25 RAG baseline and a local Haystack pipeline ran the same
12-question corpus twice on an RTX 3050 6 GB Windows laptop. All three used
the same local llama3.2:3b answer model, prompt, context budget and citation
parser. The benchmark reported no detected access leaks across 72 requests.

| Retrieval | Recall@4 | LLM-judged answer accuracy | Reference-review accuracy | LLM-judged citation precision | Median | p95 | Detected access leaks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EKIP hybrid + reranker | 100% | 0/8 | 8/8 | 93.8% | 596 ms | 1,175 ms | 0/24 |
| Naive BM25 RAG | 100% | 1/8 | 7/8 | 87.5% | 392 ms | 1,044 ms | 0/24 |
| Haystack InMemoryBM25 | 100% | 0/8 | 6/8 | 90.6% | 350 ms | 2,290 ms | 0/24 |

[Measured metrics](head-to-head-results.json) |
[Answer-by-answer reference review](head-to-head-reference-review.json)

## Method

The comparison used the repository's [synthetic question set](../question_set.json).
Each repeat included four answerable questions, four unanswerable questions
with restricted decoys, and four conflicting questions. EKIP ran its
production text retrieval and reranking against a disposable in-memory
Qdrant collection. Naive BM25 used rank-bm25 0.2.2 on the authorized fixture
passages. Haystack 2.10.0 used its InMemoryBM25Retriever and applied the
same fixture scope through a metadata filter. The Haystack and naive
alternatives used no cross-encoder. No per-system tuning was performed.
[Haystack retriever documentation](https://docs.haystack.deepset.ai/docs/inmemorybm25retriever)

All variants used the same LLM and evidence limits. The access check rejects
forbidden passages at retrieval, during context assembly and in citations,
and checks the final text for each fixture's restricted phrases. The result
measures isolation under the fixture grants. Deployed authentication,
mixed-format ingestion, previews and visual retrieval need separate coverage.

Latency measures in-process planning, query encoding where applicable,
retrieval, reranking and answer generation, including local Ollama calls.
It excludes index construction, HTTP application routing and the judge.
Each variant has only 24 latency samples, and each group has 16 scored
citation sets. The p95 values are nearest-rank percentiles.

The independent qwen2.5-coder:3b judge ran after all answers were generated.
It rejected several responses that contained the complete reference answer.
For example, it scored EKIP's exact three-day remote work allowance and
manager approval requirement as incorrect in both repeats. The reference
review checks each answer for every required detail and contradictory claims.
It accepts equivalent wording and the ordered opening and closing times.
The judge scores are reported as recorded. This small fixture supports no
general accuracy or latency guarantee.

## Reproduce

Use revision `fdbfdc4` with the AI-service requirements and
`haystack-ai==2.10.0` in a benchmark environment. Cache the EKIP encoder and
reranker and install the two local Ollama models named in the measured
configuration. A PowerShell example from the repository root follows.

    $env:LLM_MODEL = 'llama3.2:3b'
    $env:HAYSTACK_TELEMETRY_ENABLED = 'false'
    $env:OMP_NUM_THREADS = '4'
    python evaluate.py --head-to-head --mode live --repeats 2 --ollama-url http://127.0.0.1:11434 --output head-to-head.json --details head-to-head-details.json

The output records corpus and model digests, prompt hashes, latency samples
and judged scores. Compare using the recorded model weights and fixture.
