# Project Roadmap

This roadmap distinguishes capabilities already present in the repository
from work that remains. “Implemented” means code is present; it does not by
itself mean the feature has production-level reliability or complete automated
coverage.

## Core application and RAG — implemented

- [x] React frontend and Express API
- [x] Organization signup, authentication, custom RBAC roles, and refresh tokens
- [x] PostgreSQL schema and Prisma migrations
- [x] PDF, DOCX, XLSX, and TXT ingestion with hidden-content and prompt-injection sanitization
- [x] Durable PostgreSQL-backed indexing queue with retries, lease reclamation, and SHA-256 deduplication
- [x] Clean version replacement, numbered publication editions (`DocumentVersion`), **Supersedes** links, and conflict-aware citations
- [x] OCR fallback for scanned PDFs and ingestion/search progress reporting
- [x] Page-aware chunking and dense text embeddings (`all-MiniLM-L6-v2`)
- [x] Qdrant indexing, active-version scoping, and ACL-revision-guarded deletion/revocation propagation
- [x] Sparse BM25, hybrid RRF retrieval, and cross-encoder reranking (`ms-marco-MiniLM-L-6-v2`)
- [x] Pre-retrieval Qdrant filtering plus pre-generation and pre-release PostgreSQL permission rechecks
- [x] Ollama text generation, JSON-isolated prompts, and verified quotation/citation extraction
- [x] Natural-language to PostgreSQL (NL-to-SQL) with table, column, and row-level policies, charts, and CSV export
- [x] User answer history (documents and SQL) and retained-PDF preview support
- [x] RAG evaluation harness, mixed-format demo corpus, RBAC isolation suite, and CI regression gates
- [x] Docker Compose development environment

## Administration and integrations — implemented, continue improving

- [x] Workspace, department, and document-folder administration APIs and UI
- [x] Ranked role administration and separately grantable Playground and Simulator access
- [x] Searchable department document library with status filters and authorized folder deletion
- [x] User lifecycle APIs and department-grouped management UI
- [x] **RAG Playground** (role-scoped trace and per-run tuning) and **Permission Simulator** (zero-LLM eligibility check)
- [x] Append-only Audit Log UI/CSV export and 7-day Query Analytics
- [x] Workspace settings and external PostgreSQL Data Sources configuration UI
- [x] Google Drive OAuth and file/folder import into the durable queue
- [ ] Improve Google Drive error handling, scheduled sync, and permission mirroring
- [ ] Expand governance workflows (approvals, request access, PII masking)

## Visual document understanding — optional implementation

- [x] ColPali page embeddings
- [x] Qwen2-VL visual question answering
- [x] Visual service registered in the Docker Compose `ai` profile
- [x] Scanned-PDF forwarding from the text ingestion flow
- [ ] Validate supported hardware, runtime, memory, and timeout configurations
- [ ] Add durable visual-pipeline integration and quality tests

## Reliability and production readiness — future work

- [x] Add a repeatable retrieval and answer-quality evaluation benchmark and PR gate (`evaluate.py`, `ci_eval.yml`)
- [x] Test tenant and role isolation across mixed-format demo corpus fixtures (`test_rbac_leakage.py`, `test_demo_corpus.py`)
- [x] Lockfile-based web and backend image builds, a dedicated migration job, npm advisory checks, and a Compose startup test in CI
- [x] Publish [deployment and security checks](10_Deployment_Handbook.md#production-deployment-checks)
- [ ] Phase 2 retrieval, trust, chat threads/streaming, and unified routing upgrades (items 12–36)
- [ ] Validate backups, restore, shared rate limiting, connector egress, and
  inference capacity on the intended production infrastructure
- [ ] Add structured logging, metrics, and operational alerting
- [ ] Review security controls and operational limits before production use
- [ ] Improve graceful startup and text-only configuration when GPU resources
  are unavailable

## Archive

The [milestone plan](archive/EKIP_Documentation_and_Update_Plan.md) preserves
historical item numbers. The [progress snapshot](archive/PROJECT_PROGRESS.md)
and [project report](archive/EKIP_PROJECT_REPORT_SOURCE.md) record earlier
delivery and evaluation evidence.

## How to contribute

Use the [README](../README.md) for setup. Update the relevant handbook when
changing behavior, and include test evidence and a `Closes #<number>` issue
reference in pull requests when applicable.
