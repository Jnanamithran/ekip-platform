# EKIP

A self-hosted workspace for asking questions about company documents, with
citations, edition tracking and live document authorization.

[Watch the benchmark and cited-answer demo](demo.mp4) |
[Read the Phase 3 release report](../PHASE_3_RELEASE.md) |
[Reproduce the benchmark](../../baseline/HEAD_TO_HEAD.md)

## Demonstration

The video shows the actual remote-work policy answer and source returned in
a live fixture run, then summarizes its access checks and measured latency.
The example asks how many days per week employees can work remotely.
The answer cites the allowance of up to three days and the requirement for
manager approval. [View the recorded answer and reference](../../baseline/head-to-head-reference-review.json)

| Live RAG comparison | Median pipeline latency | Reference complete |
| --- | ---: | ---: |
| EKIP hybrid + reranker | 596 ms | 8 of 8 |
| Naive BM25 | 392 ms | 7 of 8 |
| Haystack BM25 | 350 ms | 6 of 8 |

All three pipelines used llama3.2:3b and the same 12-question corpus, repeated
twice per pipeline. The access checks detected zero leaks in 72 fixture
requests. The report explains the fixture limits and the difference between
the reference review and automated judge scores.
[Measured results](../../baseline/head-to-head-results.json)

## Run EKIP

Follow the [local setup guide](../../LOCAL_RUNNING.md) for the application,
database and model services. Use the [system architecture](../05_System_Architecture.md)
to trace a request from the browser through authorization, search and generation.
Air-gapped verification and clean recovery are target-host release checks.

## R?sum? link

[EKIP project, demonstration and benchmark](https://github.com/Jnanamithran/ekip-platform/blob/main/docs/project/README.md)

Suggested project entry:

> Built EKIP, a self-hosted document Q&A platform with version-aware
> retrieval, citations and workspace access control. Compared production
> hybrid retrieval with naive BM25 and local Haystack on a shared 72-request
> benchmark and published the scope, accuracy and latency results.
