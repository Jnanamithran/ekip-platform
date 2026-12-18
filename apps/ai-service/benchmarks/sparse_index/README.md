# Persistent BM25 and native sparse comparison

This is an isolated evaluation. It does not replace the live per-query
`rank_bm25` path. It compares:

1. Current per-query BM25 over already authorized passages.
2. Qdrant 1.20.0 BM25 scoring on a persistent full-text payload index.
3. Qdrant native sparse vectors with server-side IDF.

The benchmark is pinned to the Compose server version, Qdrant 1.20.0. The
Python application pins `qdrant-client==1.9.1`, which predates Qdrant's text
scoring and scoped-IDF query models. The harness uses Qdrant's REST API for
these newer server features; it does not update the application client or
change production retrieval.

## Run

Start the Compose Qdrant service, then run from repository root:

```powershell
python apps/ai-service/benchmarks/sparse_index/benchmark.py --qdrant-url http://localhost:6333 --repeats 5 --output $env:TEMP/sparse-comparison.json
$env:QDRANT_INTEGRATION_URL = "http://localhost:6333"
python -m pytest apps/ai-service/tests/test_sparse_index_benchmark.py
```

The benchmark creates a uniquely named temporary collection and deletes it
when finished. It exits if the server does not report version `1.20.0`.
Results include Recall@3, MRR, mean query latency, and p95 query latency for a
small labeled fixture. The fixture is a smoke comparison, not production
quality evidence.

## Authorization and lifecycle checks

All Qdrant searches send the RBAC payload filter before scoring. The same
filter scopes IDF statistics, so unauthorized tenant, workspace, department,
role, and pending points do not contribute to the score population. The
lifecycle smoke check tests a role grant and revocation, point deletion, and
full-text index rebuild from existing payloads. The legacy baseline filters
the fixture candidate list before constructing `BM25Okapi`.

Native sparse term weights use term frequency saturation with `b=0`; this
keeps stored weights independent of other tenants' document lengths. Qdrant
applies IDF from the filtered corpus. Therefore its score semantics differ
from current BM25Okapi, which uses length normalization (`b=0.75`). Compare
rank metrics, not raw scores.

## Payload indexes

The application ensures keyword indexes for `org_id`, `workspace_id`,
`department_id`, `allowed_role_ids`, and `document_id` on startup. Existing
collections get any missing indexes, so RBAC filters do not silently fall
back to payload scans.

Official references: [Qdrant BM25 full-text scoring](https://qdrant.tech/documentation/search/text-search/full-text-search/),
[scoped IDF statistics](https://qdrant.tech/documentation/manage-data/multitenancy/),
and [payload indexes](https://qdrant.tech/documentation/indexing/).
