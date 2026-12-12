# Historical RAG demos

These manual scripts demonstrate ingestion, hybrid retrieval, reranking,
generation, and citations. The maintained regression suite lives in
[`tests/`](../../tests/) and uses the [synthetic corpus](../../tests/fixtures/demo_corpus/).

Run a demo from `apps/ai-service` with its Python environment active. Set
`QDRANT_URL` to a disposable Qdrant instance and `OLLAMA_URL` to a local
model server. The demos use fixed example principals. The end-to-end demo
writes documents to Qdrant. Use only sample documents and discard that
environment through your usual development lifecycle.

```powershell
python -m benchmarks.manual.demo tests/fixtures/demo_corpus/documents/library-hours.pdf "When does the library open?"
```

The narrower demonstrations are `benchmarks.manual.demo_hybrid`,
`benchmarks.manual.demo_reranker`, `benchmarks.manual.demo_generation`,
and `benchmarks.manual.demo_citations`.
