# EKIP Phase 3 release report

> Historical release snapshot. Its measurements describe the runs recorded
> below; use the [current roadmap](11_Project_Roadmap.md) and
> [feature inventory](../FEATURES.md) for present-day implementation status.

Phase 3 prepares governance workflows, document research, connector sync and
self-hosted operations for review. Each item lands through its own pull request.
Merge prerequisite branches before reviewing dependent changes.

## Product and operations

- Document owners can review access requests, approve staged editions, verify
  content and track review dates. The Knowledge Health view shows stale,
  duplicate and unverified editions, recorded conflicts and unanswered
  questions.
- Document Ask adds bounded research, time-scoped retrieval, scoped semantic
  caching and viewer-specific masking. Compare can extract field tables with
  cited evidence. Citation relationships connect answers to earlier editions
  and related documents.
- Scheduled sources cover mounted folders, public GitHub repositories and
  Google Drive. Scheduled Drive copies require valid, directly mapped Google
  identity access alongside EKIP grants.
- The operations changes add model selection, usage and queue telemetry,
  scoped programmatic Ask, backups and offline deployment tooling.

[System architecture](05_System_Architecture.md) |
[Deployment handbook](10_Deployment_Handbook.md) |
[Project page and demonstration](project/README.md)

## Measured results

The [live head-to-head benchmark](../baseline/HEAD_TO_HEAD.md) ran 72 requests
over the same 12-question synthetic corpus with a common llama3.2:3b model on
an RTX 3050 6 GB Windows laptop. Scope checks detected zero restricted fixture
passages or protected fixture phrases in the tested outputs.

| Pipeline | Recall@4 | Reference-review accuracy | LLM-judged citation precision | Median pipeline latency |
| --- | ---: | ---: | ---: | ---: |
| EKIP hybrid + reranker | 100% | 8/8 | 93.8% | 596 ms |
| Naive BM25 RAG | 100% | 7/8 | 87.5% | 392 ms |
| Haystack BM25 RAG | 100% | 6/8 | 90.6% | 350 ms |

The reference review checks completeness on eight answerable responses per
pipeline. The independent LLM judge rejected several answers that covered
their reference. The benchmark preserves those verdicts and reports the
reference review alongside them. Citation precision uses 16 scored citation
sets per pipeline. Latency measures the in-process text pipeline and local
model call. It excludes upload, indexing, the application HTTP path and judging.
The corpus size and scope limit generalization.

The deterministic evaluation covered access-isolation and edition fixtures
with 16 questions. Both checked-in regression gates passed.
[Evaluation method and tested scope](https://github.com/Jnanamithran/ekip-platform/pull/537)

A separate multilingual comparison ranked the gold passage first for 18 of
18 questions with the multilingual encoder and reranker, compared with 7 of
18 for the current pair. Median retrieval and reranking rose from 59 ms to
106 ms on CPU. This was a small retrieval-only fixture.
[Multilingual benchmark](https://github.com/Jnanamithran/ekip-platform/pull/544)

## Acceptance still open

- Run a clean PostgreSQL, Qdrant and source-file restore drill, and exercise
  the offline install and no-egress workflow on a Linux Docker target.
- Measure queue pressure, cancellation, memory usage and parallel
  ingestion plus chat on the target single-GPU deployment.
- Verify federated sign-in against an actual OIDC and SAML deployment, and
  complete live Drive sync and revocation verification with the target tenant.
- Document impact currently covers saved answers and co-cited documents.
  Assistant dependencies require a saved assistant-to-source relationship.

The release status remains a candidate until the target deployment
checks are complete.
