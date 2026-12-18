# Contextual retrieval experiment

Contextual retrieval stays behind `CONTEXTUAL_RETRIEVAL_ENABLED` until a larger
labeled corpus confirms the initial retrieval gain.

## Initial result

Measured on the 15-passage, seven-question fixture in this directory with
`hybrid-rerank`, `k=2`, and two repeats. Both runs used the same embedding model,
reranker, `llama3.2:3b` answer model, and `qwen2.5-coder:3b` judge.

| Metric | Baseline | Contextual |
| --- | ---: | ---: |
| Recall@2 | 0.600 | 1.000 |
| Both conflict sources@2 | 1.000 | 1.000 |
| Citation precision | 1.000 | 0.950 |
| Faithfulness | 0.917 | 0.933 |
| Answer accuracy | 0.250 | 0.500 |

The contextualization pass took 15.54 seconds for 15 chunks (1.04 seconds per
chunk), used 2,140 input and 291 output tokens, and had zero model-call failures.
Recall and answer accuracy improved on this targeted fixture, while citation
precision fell by 0.05. Seven questions are too few to justify enabling the
extra ingestion cost by default. Collect results on a larger labeled corpus
before changing the flag.

## Reproduce

Run from the repository root with the local models installed:

```powershell
python evaluate.py --mode live --fixture apps/ai-service/benchmarks/contextual_retrieval/question_set.json --variants hybrid-rerank --k 2 --repeats 2 --output baseline.json
python evaluate.py --mode live --contextual --fixture apps/ai-service/benchmarks/contextual_retrieval/question_set.json --variants hybrid-rerank --k 2 --repeats 2 --output contextual.json
```

The contextual report includes context model, passage count, Ollama prompt and
completion tokens, generation time, and failures under `config.context_generation`.
