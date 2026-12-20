# English and Malayalam retrieval benchmark

The multilingual embedding and reranker retrieved and ranked the correct
passage first for 18 of 18 synthetic questions. The production model pair
ranked 7 of 18 first. Median embedding plus reranking time rose from 59 ms to
106 ms, using four CPU threads. All four configurations used CPU model
parameters and allocated 0 bytes of PyTorch GPU memory on a Windows laptop
with an RTX 3050 6 GB GPU.

| Encoder | Reranker | Candidate recall@5 | Top-1 English | Top-1 Malayalam | Top-1 code-switch | MRR@5 | Median query |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BGE small English | MiniLM English | 9/18 | 2/6 | 1/6 | 4/6 | 0.431 | 59 ms |
| BGE small English | mMiniLM multilingual | 9/18 | 3/6 | 2/6 | 4/6 | 0.500 | 100 ms |
| E5 small multilingual | MiniLM English | 18/18 | 3/6 | 1/6 | 4/6 | 0.643 | 62 ms |
| E5 small multilingual | mMiniLM multilingual | 18/18 | 6/6 | 6/6 | 6/6 | 1.000 | 106 ms |

[Per-question rankings, model revisions and timings](measured.json)

## Method

Each configuration searched the same 12 mixed-language passages. Dense cosine
similarity selected five candidates, then the cross-encoder reranked those
five. Six queries each were English, Malayalam or Malayalam-English
code-switching. Some English and Malayalam questions required finding
evidence in the other language. Every question had one labeled passage.
Candidate recall measures whether the gold passage reached the reranker.
MRR@5 assigns zero to missed passages and otherwise uses the reciprocal of
the gold passage's rank. Query timing excludes model loading and corpus
embedding. All configurations used the same candidate count and CPU thread
budget.

The baseline uses the production BGE query prefix and English MiniLM
reranker. The multilingual model pair uses the published E5 query and passage
prefixes and multilingual MS MARCO cross-encoder. [E5 small model card](https://huggingface.co/intfloat/multilingual-e5-small) |
[mMiniLM model card](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1)

## Reproduce

Cache the four model revisions listed in the measured report. Use the AI
service's Python environment from the repository root.

    python apps/ai-service/benchmarks/multilingual/evaluate.py --output multilingual-results.json

For snapshots outside the default Hugging Face cache, pass their paths with
the four model options listed by `evaluate.py --help`. Use `--baseline-only`
to reproduce just the production-model row with its cached weights.

The benchmark compares model components in isolation. BM25, Qdrant,
ingestion, authorization and answer generation are outside its scope.
The synthetic corpus is small. Production model defaults remain the same
pending results on representative documents and full Ask workloads.
