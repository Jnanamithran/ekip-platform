# EKIP Project Progress

> Historical reference. Use the [current roadmap](../11_Project_Roadmap.md) for release status and the [deployment handbook](../10_Deployment_Handbook.md) for setup.

> Last reviewed: 2026-12-20
> Project stage: functional local development prototype
> Current branch at review: `main` (`441a1fe`, tag `v0.4`)
> For setup and usage, start with the [README](../../README.md) and [FEATURES.md](../../FEATURES.md).

## Overview

EKIP is a local-first document workspace with a React frontend, Express and
Prisma backend, PostgreSQL, a FastAPI text AI service, Qdrant, and Ollama. The
repository contains an end-to-end path for managing users and documents,
indexing document content, searching authorized content, and returning answers
with citations.

This report describes capabilities visible in the repository as of the review
date. Code being present does not establish that every feature has been
validated in a live deployment. EKIP remains a development prototype, not a
production-hardened service.

## Current implementation

| Area | Status | Implemented scope |
| --- | --- | --- |
| Frontend (`apps/frontend`) | Implemented | React 19/Vite sign-up and login, account settings, unified Ask (streaming SSE answers, documents, PostgreSQL SQL, automatic routing, claim verification, saved/branched/shared conversations, charts/CSV export, `SourceVerificationDrawer`), **Prompt Library**, **Compare documents**, `Ctrl/Cmd+K` **Command Palette**, **Admin Console**, Documents (folder hierarchy, SHA-256 deduplication status, job retries, editions/supersedes, region-highlighted & text/PDF previews), **RAG Playground** (with saved traces), **Permission Simulator**, workspace/department/user/ranked-role management, Data Sources policies, **Analytics** (query + retrieval), **Knowledge Gaps**, **Evaluation Candidates**, Audit Log, and Google Drive integration screens. |
| Backend (`apps/backend`) | Implemented | Express APIs, Prisma/PostgreSQL access (28 models), JWT/rotating refresh auth, permission gates (`PERMISSIONS` 20 items / `OWNER_PERMISSIONS` 21 items), ranked role hierarchy (new roles placed last), durable PostgreSQL-backed ingestion queue (`DocumentIngestJob`, default 2 workers), index cleanup/ACL-sync workers (`DocumentIndexCleanup`, `DocumentIndexOperation`), retrieval trace retention worker, conversations/branches/shares, saved prompts, evaluation feedback candidates, knowledge gaps, edition & supersession management, pre-release document context authorization, NL-to-SQL source/table/column/row authorization, append-only audit log, analytics, and Google Drive integration. |
| Text AI (`apps/ai-service`) | Implemented | PDF, DOCX, XLSX, CSV, and TXT parsing with hidden-content/instruction sanitization, PDF table extraction, and word coordinates; per-page text/OCR/visual routing; structure-aware child/parent chunking + token counting + optional contextualization; embeddings (`all-MiniLM-L6-v2`); Qdrant hybrid indexing (`ekip_documents_hybrid` with named dense + sparse IDF vectors and `embeddings.migrate_hybrid`); version-aware RBAC-filtered hybrid RRF + cross-encoder retrieval and completed-answer cache; Playground & Simulator retrieval; streaming `[S#]` citation answers, claim verification, structured two-doc comparison, unified query router, deterministic SQL intent checks, supersession preference, and conflict citations; NL-to-SQL (`sqlglot` + read-only PostgreSQL execution); and document/PDF-page preview support. |
| Visual AI (`apps/ai-service-visual`) | Optional implementation | ColPali page embeddings (`ekip_visual_documents_maxsim`) and Qwen2-VL question answering for scanned pages with active-version/ACL filtering, conflict detection, and document deletion. Included in the Docker Compose `ai` profile and requires GPU/model resources. |
| PostgreSQL and Prisma | Integrated | Organization, workspace, department, user, custom role, document, document version, ingest job, index cleanup/operation, document folder & folder role access, data source & table/column/row policies, audit log, refresh/integration tokens, answer history, and progress models with migrations. |
| Qdrant | Integrated | Vector storage and retrieval for text chunks (`ekip_documents_hybrid`, dense + sparse IDF) and visual pages (`ekip_visual_documents`, `ekip_visual_documents_maxsim`). |
| Ollama | Integrated | Local streaming text generation using `qwen3.5:4b` by default (`LLM_MODEL`), fallback `llama3.2:3b` (`LLM_FALLBACK_MODEL`), and `qwen2.5-coder:7b` (`SQL_MODEL`). |
| Evaluation & Demo Corpus | Implemented | Mixed-format demo corpus (`apps/ai-service/tests/fixtures/demo_corpus/`), evaluation harness (`evaluate.py`, `compare_metrics.py`), baseline fixtures (`question_set.json`, `question_set_versions.json`), and PR regression gate. |
| Local development and Compose | Configured | Local run instructions and Docker Compose services, health checks, internal-only DB/vector ports by default (`docker-compose.dev.yml` for host access), and persistent volumes. |
| Continuous integration | Configured | GitHub Actions runs core lint/tests (`ci.yml`), RAG evaluation fixture regressions (`ci_eval.yml`), NL-to-SQL fixture checks (`nl-to-sql-ci.yml`), and visual AI tests (`visual-ci.yml`). |

## Implemented user flows

1. **Organization setup and authentication:** sign-up creates the initial
   organization, workspace, department, and Owner account. The backend
   authenticates requests and loads role permissions from the database.
   Access and refresh tokens, password controls, login protection, and account
   activation/deactivation are represented in the implementation.
2. **Workspace administration:** authorized users can manage workspace
   settings, departments, users, and custom roles. Custom roles may be
   organization-wide or department-scoped. The Manage Users page groups
   accounts under their primary department. Department operations include
   validation and safeguards for default or in-use departments.
3. **Document ingestion & lifecycle:** users with upload permission can submit PDF, DOCX, XLSX, or TXT files (or folders). Uploads queue durable PostgreSQL indexing jobs (`202 Accepted`) with SHA-256 deduplication and clean replacement, hidden-content/instruction sanitization, edition numbering (`DocumentVersion`), **Supersedes** linking, durable ACL-revision sync across Qdrant collections, and full cleanup on deletion.
4. **Question answering (Documents & SQL):** Ask supports both authorized document RAG and external PostgreSQL NL-to-SQL. Document retrieval filters by organization, workspace, department, role, and active version before scoring; text and visual pipelines recheck PostgreSQL grants and context access versions before releasing answers; and conflicting authorized editions are both cited with abstention.
5. **RAG Playground & Permission Simulator:** authorized admins can debug Dense/BM25/RRF/Reranker stages and per-run tuning in **RAG Playground** (intersecting caller and target role access) or inspect document eligibility and exclusion reasons with zero LLM calls in **Permission Simulator**.
6. **History, audit, analytics & source review:** answer history persists document and SQL results per user (with read-time document access filtering). An append-only audit log tracks system activity (`audit:view`), query analytics charts 7-day search counts, and previews enforce current permissions without browser caching on rendered page images.
7. **Google Drive:** users with the required permissions can connect Drive and import individual files or folders into the durable ingestion queue using EKIP department and role assignments; Drive's own sharing permissions are not mirrored.
8. **Optional visual processing:** scanned documents can use the separate visual pipeline (`ekip_visual_documents_maxsim` + `Qwen2-VL`) where its service, models, and GPU hardware are available.

## Authorization and product boundaries

- Roles are organization-defined and consist of named permissions; backend
  routes enforce those permissions independently of frontend navigation.
- Custom roles can be organization-wide or department-scoped. Department roles
  are constrained during assignment and document access changes; a role from
  one department cannot be selected for a document in another department.
- Document access is scoped using organization, workspace, department, and
  allowed-role metadata. Department grants are constrained to the user's
  workspace; they do not provide access to another workspace.
- The Owner account and Owner permissions receive special handling in the
  backend and are intended to be immutable.
- Supported upload formats are PDF, DOCX, XLSX, CSV, and TXT. PPTX is not
  supported.
- Text search and answer generation use local services in the documented
  development setup. The visual pipeline is optional and has significantly
  higher resource requirements.

## Testing and verification status

The repository includes backend Jest/supertest suites (`apps/backend/tests/`), frontend `oxlint`/build checks and Node unit tests (`apps/frontend/tests/`), text AI unit and integration tests (`apps/ai-service/tests/`), visual AI tests (`apps/ai-service-visual/tests/`), and the RAG evaluation harness (`evaluate.py`, `test_evaluate.py`).

Configured CI workflows cover:

- **Core CI** ([`ci.yml`](../../.github/workflows/ci.yml)): text AI `flake8` lint and full `pytest tests`; PostgreSQL schema and query integration tests; backend `oxlint` lint and Jest suite against PostgreSQL with Prisma migrations; and frontend `oxlint` lint and Vite build.
- **RAG Evaluation** ([`ci_eval.yml`](../../.github/workflows/ci_eval.yml)): `test_evaluate.py`, `evaluate.py` baseline regression checks (`question_set.json`), and versioned/conflict citation checks (`question_set_versions.json`).
- **NL-to-SQL CI** ([`nl-to-sql-ci.yml`](../../.github/workflows/nl-to-sql-ci.yml)): mock-model SQL scoring against PostgreSQL fixtures and SQL ask tests.
- **Visual AI CI** ([`visual-ci.yml`](../../.github/workflows/visual-ci.yml)): CPU-installed pytest suite for `apps/ai-service-visual/tests`.

Some AI tests or demo scripts require live Qdrant/Ollama services or additional setup. Consult the [LOCAL_RUNNING test guide](../../LOCAL_RUNNING.md#tests) and [AI Handbook](../08_AI_Handbook.md) before running live integration suites. This progress update is based on repository inspection of commit `441a1fe` (`v0.4`); no live test execution is claimed in this document.

## Known limitations and remaining work

Phase 1 (items 1–11) and most Phase 2 items (items 12–31, 33–36) are implemented in `main` (`v0.4`). Remaining work is tracked in [EKIP_Documentation_and_Update_Plan.md](EKIP_Documentation_and_Update_Plan.md) and [11_Project_Roadmap.md](../11_Project_Roadmap.md):

1. **Remaining Phase 2 items:** team assistants and sandboxed SQL/pandas querying directly over spreadsheets.
2. **Governance & connectors (Phase 3):** PII masking, SSO/SCIM, request access, document approval workflows, scheduled Drive sync with permission mirroring, and additional connectors.
3. **Production operations (Phase 3):** backup/restore drills, structured metrics/alerting, air-gapped packaging with no-egress verification, scoped public REST API, and head-to-head benchmarks.
4. **Visual pipeline validation:** validate GPU/runtime memory and latency profiles on 6 GB targets and add durable live integration coverage.

For setup, known limitations, and service requirements, see the [README](../../README.md).
Related references: [system architecture](../05_System_Architecture.md),
[backend handbook](../06_Backend_Handbook.md),
[AI handbook](../08_AI_Handbook.md),
[deployment handbook](../10_Deployment_Handbook.md), and
[project roadmap](../11_Project_Roadmap.md).
