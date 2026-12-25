# Project Roadmap

This roadmap distinguishes capabilities already present in the repository
from work that remains. “Implemented” means code is present; it does not by
itself mean the feature has production-level reliability or complete automated
coverage.

## Core application and RAG — implemented

- [x] React frontend and Express API
- [x] Organization signup, authentication, custom RBAC roles, and refresh tokens
- [x] PostgreSQL schema and Prisma migrations
- [x] PDF, DOCX, XLSX, CSV, and TXT ingestion with hidden-content and prompt-injection sanitization
- [x] PDF table extraction (`Page.find_tables()`), word-level bounding boxes, and citation region highlights
- [x] Durable PostgreSQL-backed indexing queue with retries, lease reclamation, and SHA-256 deduplication
- [x] Clean version replacement, numbered publication editions (`DocumentVersion`), **Supersedes** links, and conflict-aware citations
- [x] Per-page text/OCR/visual routing, EasyOCR fallback for scanned PDFs, and ingestion/search progress reporting
- [x] Structure-aware child/parent chunking (`CHUNKING_STRATEGY=structure`, opt-in `PARENT_CONTEXT_ENABLED`) and dense text embeddings (`all-MiniLM-L6-v2`)
- [x] Experimental contextual retrieval (`CONTEXTUAL_RETRIEVAL_ENABLED=false` by default) with token-budgeted context lines
- [x] Qdrant indexing, active-version scoping, and ACL-revision-guarded deletion/revocation propagation
- [x] Persistent hybrid Qdrant collection (`ekip_documents_hybrid`) with named dense (`all-MiniLM-L6-v2`) + sparse IDF BM25 vectors, version-aware pre-filtering, RRF fusion, cross-encoder reranking (`ms-marco-MiniLM-L-6-v2`), completed-answer caching, and migration script (`embeddings.migrate_hybrid`)
- [x] Pre-retrieval Qdrant filtering plus pre-generation and pre-release PostgreSQL permission rechecks
- [x] Streaming Ollama text generation (`qwen3.5:4b` default, `llama3.2:3b` fallback, `<think>` suppression), JSON-isolated follow-up/SQL prompts, resolved `[S#]` citations, sentence-level support flags, and **Verify a claim** mode
- [x] Unified query router (`Documents`, `SQL`, or automatic parallel execution), deterministic SQL intent checks (`sql_intent.py`), two-document comparison (`/app/compare`), and follow-up query rewriting
- [x] Natural-language to PostgreSQL (NL-to-SQL) with table, column, and row-level policies, scalar-subquery projection checks, charts, and CSV export
- [x] Saved conversation threads, prompt branching, workspace-shared conversations with live viewer permission checks, **Prompt Library**, **Admin Console** (`/app/admin`), **SourceVerificationDrawer**, and `Ctrl/Cmd+K` **Command Palette**
- [x] Refresh-safe selected conversation and access-filtered answer history
- [x] Ask product help for search settings, accessible documents, and permission-checked role lists
- [x] Answer ratings, consented evaluation feedback review/synthetic export (**Evaluation Candidates**), and retained-PDF/region preview support
- [x] RAG evaluation harness, mixed-format demo corpus, RBAC isolation suite, and CI regression gates
- [x] Docker Compose development environment

## Administration and integrations — implemented, continue improving

- [x] Workspace, department, and document-folder administration APIs and UI
- [x] Ranked role administration (`PATCH /roles/:id/reorder`, new roles placed last) and granular permissions (20 assignable grants + Owner-only `audit:view`), including Simulator, Data Sources, Evaluations, Team Prompts, and Knowledge Gaps
- [x] Searchable department document library with status filters and authorized folder deletion
- [x] User lifecycle APIs and department-grouped management UI
- [x] **Permission Simulator** (zero-LLM eligibility check)
- [x] Append-only Audit Log UI/CSV export, 7-day Query & Retrieval Analytics, and 90-day clustered **Knowledge Gaps**
- [x] Workspace settings and external PostgreSQL Data Sources configuration UI
- [x] Google Drive OAuth and file/folder import into the durable queue
- [x] Scheduled source connectors, including Google Drive permission mirroring and workspace-scoped copies for supported providers
- [x] Document review, access requests, and viewer-specific PII masking

## Visual document understanding — optional implementation

- [x] ColPali page embeddings
- [x] Qwen2-VL visual question answering
- [x] Visual service registered in the Docker Compose `ai` profile
- [x] Per-page scanned-PDF forwarding from text ingestion and CPU fallback (`VISUAL_DEVICE=cpu`)
- [x] Visual retrieval benchmark (`evaluate_visual_pages.py`) and ranking comparison (`compare_colpali_rankings.py`)
- [ ] Validate supported production hardware, runtime, memory, and timeout configurations on target deployments
- [x] Add a live visual-pipeline smoke check for indexing, cited answers, previews, and access isolation
- [ ] Run and record the visual smoke check and benchmark on the target deployment

## Reliability and production readiness — future work

- [x] Add a repeatable retrieval and answer-quality evaluation benchmark and PR gate (`evaluate.py`, `ci_eval.yml`)
- [x] Test tenant and role isolation across mixed-format demo corpus fixtures (`test_rbac_leakage.py`, `test_demo_corpus.py`)
- [x] Lockfile-based web and backend image builds, a dedicated migration job, npm advisory checks, and a Compose startup test in CI
- [x] Publish [deployment and security checks](10_Deployment_Handbook.md#production-deployment-checks)
- [x] Workspace-managed Team Assistants with saved instructions, deployment model choice, and live document scope
- [x] Sandboxed, read-only SQL queries over retained CSV and XLSX files
- [ ] Run a clean PostgreSQL, Qdrant, and source-file restore drill and verify
  offline/no-egress behavior on the target Linux deployment
- [ ] Measure queue pressure, cancellation, memory use, and concurrent
  ingestion plus chat on the intended production hardware
- [ ] Verify OIDC/SAML behavior and connector authorization/revocation with
  the target identity provider and tenant
- [ ] Configure deployment-specific alerting and retention around the
  existing backend and AI-service metrics
- [ ] Review security controls and operational limits before production use
- [x] Provide and document a text-only CPU Compose profile for deployments
  without GPU resources

## Archive

The [milestone plan](archive/EKIP_Documentation_and_Update_Plan.md) preserves
historical item numbers. The [progress snapshot](archive/PROJECT_PROGRESS.md)
and [project report](archive/EKIP_PROJECT_REPORT_SOURCE.md) record earlier
delivery and evaluation evidence.

## How to contribute

Use the [README](../README.md) for setup. Update the relevant handbook when
changing behavior, and include test evidence and a `Closes #<number>` issue
reference in pull requests when applicable.
