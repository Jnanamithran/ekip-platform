# EKIP documentation and update plan

> Historical reference. Use the [current roadmap](../11_Project_Roadmap.md) for release status and the [deployment handbook](../10_Deployment_Handbook.md) for setup.

Repository baseline reviewed on 18 December 2026 at commit `6e64049` on `main`. The current-state guide describes the checkout by inspection. The roadmap lists the work and evidence needed for future updates (Phase 1 items 1–11 and most Phase 2 items 12–36 are implemented or extended). Release names describe scope and sequence.

## Current product guide

### Current features

EKIP is a local-first, multi-tenant knowledge workspace. This inventory follows features exposed by the app and API in the reviewed checkout. The current project stage is a local development prototype. [README](../../README.md)

#### Accounts, administration, and RBAC

- **Organization signup and accounts.** Signup creates an organization, its first workspace, a default department, and the protected Owner account. Users can sign in, sign out, view account details, change their password, and switch between light and dark themes. [Organization routes](../../apps/backend/src/routes/organization.routes.js) · [Account screen](../../apps/frontend/src/pages/AccountSettings.jsx) · [Dashboard layout](../../apps/frontend/src/layouts/DashboardLayout.jsx)
- **Session and password controls.** The backend uses access JWTs and rotating refresh tokens, applies password rules, and locks accounts after repeated failed sign-in attempts. Rate limits cover routes such as login, signup, Ask, uploads, and Drive imports. [Authentication controller](../../apps/backend/src/controllers/auth.controller.js) · [Rate limits](../../apps/backend/src/middleware/rateLimiter.js)
- **User management.** Authorized administrators can list users by department, create or edit accounts, assign roles and additional department access, reset passwords, and deactivate or reactivate users. [Manage Users screen](../../apps/frontend/src/pages/ManageUsers.jsx) · [Admin routes](../../apps/backend/src/routes/admin.routes.js)
- **Workspaces and departments.** Workspace APIs support creation, listing, and updates. Workspace Settings shows workspace totals, departments, and members. Department Management supports creating, editing, and deleting departments subject to default-department and assignment checks. [Workspace Settings](../../apps/frontend/src/pages/WorkspaceSettings.jsx) · [Department Management](../../apps/frontend/src/pages/DepartmentEdit.jsx) · [Admin routes](../../apps/backend/src/routes/admin.routes.js)
- **Role-based access control (RBAC) & hierarchy.** Admins can manage custom organization-wide and department-scoped roles with named permissions (`PERMISSIONS` 16 items, plus Owner-only `audit:view`) and ranked `position` reordering (`PATCH /roles/:id/reorder`). EKIP restricts navigation and enforces access server-side by authenticated organization, workspace, department, and role. [Manage Roles screen](../../apps/frontend/src/pages/RoleManagement.jsx) · [Navigation permissions](../../apps/frontend/src/lib/nav.js) · [Backend authorization middleware](../../apps/backend/src/middleware/auth.middleware.js)

#### Documents, search, and citations

- **File and folder upload with durable indexing.** Upload PDF, DOCX, XLSX, CSV, and TXT files, select multiple files, or choose a folder while preserving relative paths (50 MB per file). Uploads, Drive imports, and re-index requests return `202 Accepted` and queue durable PostgreSQL indexing jobs with lease reclamation, staged progress, up to 3 automatic retries, and manual **Retry indexing**. [Documents screen](../../apps/frontend/src/pages/Upload.jsx) · [Ingestion queue](../../apps/backend/src/services/documentIngestQueue.js) · [Document routes](../../apps/backend/src/routes/ai.routes.js)
- **SHA-256 deduplication, clean replacement, and document editions.** Re-uploading within the same name, uploader, department, folder, and role scope compares SHA-256 hashes: unchanged indexed uploads reuse the document (`200`), identical pending uploads reuse the queued job, and updated files build a staged replacement index before switching and retiring old assets. **Versions** tracks numbered publication editions (`DocumentVersion`), preserves edition labels on citations/previews, and lets authorized users link **Supersedes** relationships between readable current editions. [Document versions controller](../../apps/backend/src/controllers/documentVersions.controller.js) · [Document versions UI](../../apps/frontend/src/components/documents/DocumentVersions.jsx) · [AI handbook](../08_AI_Handbook.md)
- **Document and folder permissions with propagated revocation.** Assign role access when uploading and edit it later on individual documents or folders. Nested document folders inherit role grants at creation, and direct or folder-level access updates enqueue ACL-revision-guarded index operations (`DocumentIndexOperation`) across text, visual, and MaxSim Qdrant collections. [Document folder service](../../apps/backend/src/services/documentFolders.js) · [Index operations](../../apps/backend/src/services/documentIndexOperations.js)
- **Document preview, reindex, and propagated deletion.** Preview retained PDFs, rendered page images (with browser caching disabled and exact quote region bounding-box highlights), or extracted text/spreadsheet rows from supported documents. Re-indexing keeps the active version searchable until publish. Deleting a document removes its PostgreSQL record and queues durable cleanup (`DocumentIndexCleanup`) across all three Qdrant collections, rendered page images, and active/staged/retired files. [Document preview](../../apps/frontend/src/components/documents/DocumentPreview.jsx) · [Document controller](../../apps/backend/src/controllers/ai.controller.js)
- **Document Q&A with structure-aware RAG, confidence retry, claim verification, and conflict citations.** Choose Documents (or **Choose source automatically** via the unified query router) in Ask to query accessible content. Parsers strip supported hidden text/cells and recognizable model-directed spans at ingest, extract PDF tables and word coordinates, and split content into structure-aware child/parent chunks (`CHUNKING_STRATEGY=structure`, optional `PARENT_CONTEXT_ENABLED`, optional `CONTEXTUAL_RETRIEVAL_ENABLED`). Retrieval applies confidence-gated query rewrite/retry (`RAG_MIN_RERANKER_SCORE=6.62`, `RAG_MIN_RERANKER_MARGIN=0.19`), follow-up query rewriting over conversation context, and sentence-level support flags (`unsupported_sentences`). **Verify a claim** classifies claims as `supported`, `contradicted`, or `not_found`, and **Compare documents** (`/app/compare`) contrasts two authorized editions side by side. When readable editions include a **Supersedes** pair, EKIP prefers the successor; when distinct authorized editions disagree, EKIP cites both editions and abstains from a single conclusion. [Ask screen](../../apps/frontend/src/pages/Ask.jsx) · [Compare screen](../../apps/frontend/src/pages/CompareFiles.jsx) · [Ingest sanitization](../../apps/ai-service/ingestion/sanitization.py) · [AI handbook](../08_AI_Handbook.md) · [Text service](../../apps/ai-service/main.py)
- **Saved conversations, branching, sharing, Prompt Library, and Command Palette.** Users can manage multiple conversation threads (`AiConversation`), branch from prior turns with edited prompts, share conversations with workspace members (enforcing the viewer's live document access per turn), save/launch personal or workspace prompts in **Prompt Library** (`/app/prompts`), rate answers and submit consented evaluation feedback, and jump across permitted views using the `Ctrl/Cmd+K` **Command Palette**. [Conversations controller](../../apps/backend/src/controllers/conversations.controller.js) · [Prompt Library](../../apps/frontend/src/pages/PromptLibrary.jsx) · [Command Palette](../../apps/frontend/src/components/ui/CommandPalette.jsx)
- **Retrieval and pre-release access checks.** Dense and sparse retrieval filter by organization, workspace, department, allowed roles, and active version before scoring. Both text and visual answer pipelines check PostgreSQL grants and access versions before generation, and the backend rechecks caller permissions and all context document access versions (cited and uncited) before returning an answer. [Document authorization](../../apps/backend/src/services/documentAuthorization.js) · [Text service](../../apps/ai-service/main.py) · [Visual service](../../apps/ai-service-visual/main.py) · [Document controller](../../apps/backend/src/controllers/ai.controller.js)
- **RAG Playground, Retrieval Traces, and Permission Simulator.** Authorized admins can inspect Dense, BM25, RRF, Reranker, exact prompt messages, stage timings, and saved `RetrievalTrace` history in **RAG Playground** with temporary per-run parameter tuning (intersecting caller and target role scope, excluded from answer history), or check document eligibility, chunk matches, and exclusion reasons with zero LLM calls in **Permission Simulator**. [RAG Playground](../../apps/frontend/src/pages/RagPlayground.jsx) · [Permission Simulator](../../apps/frontend/src/pages/PermissionSimulator.jsx) · [Playground controller](../../apps/backend/src/controllers/playground.controller.js) · [Simulator controller](../../apps/backend/src/controllers/permissionSimulator.controller.js)
- **Citations and scanned PDFs.** Open cited PDF pages, region-highlighted page images, extracted excerpts with spreadsheet `sheet_name`/`cell_range`, or rendered visual page images. Per-page routing tries EasyOCR before sending unresolved pages to the optional visual service (`ColPali` + `Qwen2-VL`, with `VISUAL_DEVICE=cpu` fallback). [Citation tab](../../apps/frontend/src/components/citations/CitationTab.jsx) · [PDF parser](../../apps/ai-service/ingestion/parsers/pdf_parser.py) · [Visual service](../../apps/ai-service-visual/main.py)

#### Natural-language to SQL (NL-to-SQL)

- **PostgreSQL data source administration.** Authorized admins can add or delete saved connections, test connectivity, inspect and refresh schema metadata, configure access policies, and activate or deactivate sources. Database credentials are stored encrypted. [Data Sources screen](../../apps/frontend/src/pages/DataSources.jsx) · [Data source controller](../../apps/backend/src/controllers/dataSource.controller.js)
- **SQL source, table, column, and row permissions.** Ask lists active PostgreSQL sources the user can query. Roles can receive individual table and column grants. Configured row policies map external column values to EKIP organization, workspace, department, or role scopes. [SQL source authorization](../../apps/backend/src/services/sqlSourceAuthorization.js) · [SQL row policy enforcement](../../apps/ai-service/generation/tenant_sql.py)
- **Ask a database in plain language.** Choose an available PostgreSQL source in the same Ask screen. The SQL service generates a PostgreSQL `SELECT` using the permitted schema, validates the statement, and runs it in a read-only transaction with a statement timeout and row cap. An eligible execution error can trigger one correction attempt. [Ask screen](../../apps/frontend/src/pages/Ask.jsx) · [SQL generation](../../apps/ai-service/generation/sql_query.py) · [Read-only execution](../../apps/ai-service/data_sources/postgres.py)
- **SQL results, charts, and CSV export.** Review the executed SQL and result summary, sort and page through returned rows, and download the result as CSV. Compatible result columns can display a bar, line, or share-of-total chart. [SQL answer view](../../apps/frontend/src/components/results/SqlAnswerResult.jsx) · [Results table](../../apps/frontend/src/components/results/ResultsTable.jsx) · [Chart selection](../../apps/frontend/src/components/results/chartData.js)
- **Saved question and answer history.** Ask reloads the signed-in user's previous document and SQL answers, including saved SQL result data. Users can clear their own history. [Ask screen](../../apps/frontend/src/pages/Ask.jsx) · [Document and SQL answer controller](../../apps/backend/src/controllers/ai.controller.js)

#### Drive, audit, analytics, and local operation

- **Google Drive import.** Connect or disconnect Drive through OAuth, browse folders, and import selected files or folders. Imports preserve folder paths and use the EKIP department and role assignments selected during import. This flow requires Google OAuth configuration. [Integrations screen](../../apps/frontend/src/pages/Integrations.jsx) · [Drive controller](../../apps/backend/src/controllers/integrations.controller.js)
- **Audit log.** EKIP records events such as sign-ins, account and access changes, document actions, searches, and SQL queries in an append-only log. Owners can filter by user, action, resource type, or date, inspect event details, and view a user's activity timeline. A backend endpoint exports a filtered CSV. [Audit Log screen](../../apps/frontend/src/pages/AuditLog.jsx) · [Admin routes](../../apps/backend/src/routes/admin.routes.js) · [Audit log migration](../../apps/backend/src/prisma/migrations/20261209020000_enforce_append_only_audit_log/migration.sql)
- **Query, retrieval, and knowledge-gap analytics.** The analytics screen charts document search activity for the last seven UTC days plus retrieval trace volume, average latency, and prompt/output tokens (`GET /admin/analytics/retrieval`). **Knowledge Gaps** (`/app/knowledge-gaps`) clusters unanswered questions over the last 90 days, and **Evaluation Candidates** (`/app/evaluation-candidates`) lets workspace managers review, approve, and export synthetic feedback fixtures. [Query chart](../../apps/frontend/src/components/dashboard/QueryActivityChart.jsx) · [Knowledge Gaps](../../apps/frontend/src/pages/KnowledgeGaps.jsx) · [Evaluation Candidates](../../apps/frontend/src/pages/EvaluationCandidates.jsx) · [Analytics tests](../../apps/backend/tests/query-analytics.test.js)
- **Local deployment.** Run the text stack with Docker Compose or start the services directly on Windows. The stack includes health checks, automatic backend migrations on Compose startup, and persistent volumes. The visual service is opt-in when starting the text stack. [Compose configuration](../../docker-compose.yml) · [Local Windows guide](../../LOCAL_RUNNING.md)

### Architecture and authorization

| Component | Responsibilities |
| --- | --- |
| React, Vite and Tailwind frontend | Signup, Ask, citation previews, document upload, administration and integrations. |
| Express, Prisma and PostgreSQL | Identity, role grants, document and folder metadata, access versions, data source policies, history and audit events. |
| FastAPI text service | File parsing, OCR fallback, chunking, text retrieval, citation grounding and the text-to-SQL service. |
| Qdrant | Text and visual indexes with tenant and document access metadata. |
| Ollama | Local generation. The default document answer model is `qwen3.5:4b` (`llama3.2:3b` fallback). |
| Optional FastAPI visual service | Renders PDF pages, indexes them with ColPali and uses Qwen2-VL for visual answers. |

The text service splits page-aware text into default 200-word chunks with 40 words of overlap and embeds them with `all-MiniLM-L6-v2`. It filters the Qdrant dense search by access and builds a fresh in-memory BM25 index over authorized chunks for each query. Reciprocal rank fusion merges the two result sets. The `ms-marco-MiniLM-L-6-v2` cross-encoder reranks candidates. The text answer flow uses source markers to map verified passages back to document, page or sheet details, and abstains when it cannot verify the selected quotations. The optional visual path returns page citations. Low-text PDF pages can use OCR, and scanned PDFs can reach the visual service. [System architecture](../05_System_Architecture.md) · [AI handbook](../08_AI_Handbook.md) · [Chunking defaults](../../apps/ai-service/chunking/sliding_window.py) · [Retrieval implementation](../../apps/ai-service/retrieval/service.py)

**RBAC before retrieval is the core invariant.** The backend derives organization, workspace, department and role scope from the authenticated caller. Every retrieval route must restrict candidates before scoring. The current text and visual services also re-check document permissions and access versions through the PostgreSQL-backed backend before sending context to a model. The document Ask backend verifies access versions again before returning results. Future sharing, traces, assistants, caching, source previews and API keys must enforce the current viewer's permissions. [Document authorization](../../apps/backend/src/services/documentAuthorization.js) · [Text answer flow](../../apps/ai-service/main.py) · [Visual answer flow](../../apps/ai-service-visual/main.py) · [Backend answer flow](../../apps/backend/src/controllers/ai.controller.js)

### Local setup and operations

1. For Docker Compose, start with the root `.env.example` and set `JWT_SECRET`, `AI_SERVICE_API_KEY`, `POSTGRES_PASSWORD`, `TOKEN_ENCRYPTION_KEY` and `OAUTH_STATE_SECRET` to private values. The backend and AI services share `AI_SERVICE_API_KEY`. Keep the existing token encryption key when carrying over saved credentials. [Quickstart](../../README.md#quickstart) · [Root environment template](../../.env.example)
2. From the repository root, run `docker compose up --build -d frontend ai-service`. Once Ollama is running, run `docker compose --profile ai exec ollama ollama pull qwen3.5:4b` (and optionally `llama3.2:3b` as fallback). Compose applies Prisma migrations at backend startup. First-time builds or model downloads can require network access. [Compose configuration](../../docker-compose.yml)
3. Open `http://localhost:5173`. The backend and text AI health endpoints are `http://localhost:5000/health` and `http://localhost:8000/health`. PostgreSQL, Qdrant and Ollama are internal to the default Compose network. Use the development override if host tools need loopback access. [Development override](../../docker-compose.dev.yml)
4. For the visual service, add `ai-service-visual` to the Compose start command on a host with NVIDIA GPU support. For direct local startup on Windows, start PostgreSQL, Qdrant and Ollama, then run the backend, text AI service and frontend in separate terminals. [Deployment handbook](../10_Deployment_Handbook.md) · [Local setup guide](../../LOCAL_RUNNING.md)
5. Use `docker compose --profile ai ps` and service logs to diagnose startup. `docker compose --profile ai down` stops the stack and preserves named volumes. The documented setup supports development and local evaluation. Restore drills, offline packaging and verified no-egress operation are items 61–63. [Deployment handbook](../10_Deployment_Handbook.md#verification-and-troubleshooting)

### Verification and evidence

- For backend changes, run `npm --prefix apps/backend run lint` and `npm --prefix apps/backend test`. For frontend changes, run `npm --prefix apps/frontend run lint`, `npm --prefix apps/frontend run build`, and `node --test apps/frontend/tests/*.test.js`. Install the relevant app's dependencies first. [Checks](../../README.md#checks)
- The repository includes backend Jest/supertest suites (`apps/backend/tests/`), frontend `oxlint`/build checks and Node unit tests (`apps/frontend/tests/`), text AI unit and PostgreSQL integration suites (`apps/ai-service/tests/`), visual AI unit tests (`apps/ai-service-visual/tests/`), a mixed-format demo corpus (`apps/ai-service/tests/fixtures/demo_corpus/`), and the RAG evaluation harness (`evaluate.py`, `compare_metrics.py`, `test_evaluate.py`).
- CI workflows cover core AI/backend/frontend checks, RAG fixture regression and versioned-conflict gates, visual service tests, and mock-model SQL scoring. [Core CI](../../.github/workflows/ci.yml) · [RAG Evaluation CI](../../.github/workflows/ci_eval.yml) · [Visual CI](../../.github/workflows/visual-ci.yml) · [SQL CI](../../.github/workflows/nl-to-sql-ci.yml) · [SQL fixture](../../apps/ai-service/tests/fixtures/README.md) · [SQL model benchmark](../../apps/ai-service/benchmarks/text_to_sql/README.md)
- In pull requests, describe the user-visible change and include the relevant checks, permission cases and any setup or migration steps. Use synthetic data in examples and screenshots. [Contributing](../../CONTRIBUTING.md) · [Pull request template](../../.github/PULL_REQUEST_TEMPLATE.md)
- Future reports should attach the tested revision, fixture version, configuration, hardware, commands and results so a reader can reproduce the reported behavior.

## Core roadmap

**Status as of this review** uses **Done** for a requirement implemented with Phase 1 regression checks in this checkout, **Extend** for a capability with a starting implementation, **Verify** for a requirement with an implemented path that needs release evidence, and **Plan** for work to schedule. The first column is the 1–68 roadmap number. The second preserves the original request IDs, including `N16` within `N2` and `N11` as a separate item from `N1`.

### Phase 1 · Trustworthy foundation (11 items — complete)

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 1 | 1 | **Evaluation harness and ablation table.** Run a fixed question set with answerable, unanswerable and conflicting-source cases. Record recall@k, citation precision, faithfulness and abstention rate. Add a pull-request gate (`ci_eval.yml`, `evaluate.py`, `compare_metrics.py`) and baseline metrics. | Done |
| 2 | 2 | **Cross-tenant and cross-role isolation tests.** Cover roles and tenants in the demo corpus (`test_rbac_leakage.py`, `test_visual_service.py`), including workspace and department scopes, custom roles and adversarial test questions. Assert restricted chunks, source details and answer text stay out of accessible results and model context. | Done |
| 3 | 3 | **Demo document corpus.** Synthetic PDF, DOCX, XLSX and TXT files with tenant and role assignments, known answers, contradictory files, multiple versions and unanswerable questions (`apps/ai-service/tests/fixtures/demo_corpus/`). | Done |
| 4 | 4 | **RAG Playground.** Authorized admins (`documents:search` + `roles:manage`) inspect dense and BM25 results, RRF merges, reranker scores, final prompt, answer and stage timings for a test query with temporary tuning of top-k, fusion weights and thresholds, intersected with caller access. | Done |
| 5 | 5 | **Permission Simulator.** Authorized admins pick a user or role and query to see eligible documents and chunks, explain exclusions within the admin's view permissions, and run zero generation calls. | Done |
| 6 | 6 | **PostgreSQL permission re-check.** Pre-model and pre-release document and access-version checks for text and visual paths (`authorizeDocumentContext`). Exercises stale Qdrant metadata, revocation during a query and authorization outages. | Done |
| 7 | 7 | **Ingest sanitization and prompt hardening.** Strips supported hidden text/cells and instruction-like spans at ingest (`sanitization.py`), isolates retrieved text as JSON data in generation prompts, retains legitimate content, and verifies quotes against excerpt and original chunk. | Done |
| 8 | 8 | **Background ingestion workers.** Durable PostgreSQL jobs (`DocumentIngestJob`) handle parsing, chunking, embedding and vector upserts with lease reclamation, stage/retry status, manual retry, and non-blocking active search while jobs run. | Done |
| 9 | 9 | **File hash and clean replacement.** SHA-256 deduplication within scope (`200` reuse when unchanged, queued job reuse when pending). Replacement builds the new index before switching the active version and cleaning up retired vectors, images, and files. | Done |
| 10 | 10 | **Versions, supersession and conflicts.** Tracks `DocumentVersion` editions and explicit **Supersedes** relationships. Identifies conflicting claims among authorized sources, cites conflicting editions with abstention, and covers agreed/superseded/contradictory cases in `question_set_versions.json`. | Done |
| 11 | N4 | **Deletion and revocation propagation.** Removes deleted documents across all three Qdrant collections, page images, and active/staged/retired files (`DocumentIndexCleanup`). Enqueues ACL-revision-guarded index operations (`DocumentIndexOperation`) on direct and inherited folder grant changes and disables page-image browser caching. | Done |

**Phase exit.** Met: corpus-backed baseline and PR gate (`ci_eval.yml`), cross-tenant/role isolation tests, Playground/Simulator, pre-release PostgreSQL rechecks, sanitized ingest/prompts, durable jobs, clean version replacement, edition conflict citations, and propagated deletion/revocation.

### Phase 2 · Better answers and complete chat (25 items)

#### Index upgrades

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 12 | 11 | **Contextual retrieval.** Generate a short context line per chunk for the embedding and BM25 inputs. Measure ingestion cost on the 3B model, keep chunk plus context under 512 reranker tokens and compare quality against the baseline. Implemented behind `CONTEXTUAL_RETRIEVAL_ENABLED=false` with benchmark notes in `apps/ai-service/benchmarks/contextual_retrieval/`. | Extend |
| 13 | 12 | **Structure-aware and parent-child chunking.** Split by headings, sections and tables. Retrieve small child chunks and pass their authorized parent context to the model. Default `CHUNKING_STRATEGY=structure`, opt-in `PARENT_CONTEXT_ENABLED=false` with ablation in `apps/ai-service/benchmarks/parent_child/`. | Done |
| 14 | 13 | **Table-aware extraction.** Preserve tables as structured rows or Markdown, with source locations. Compare PyMuPDF and Docling for fidelity, speed and memory, and use background jobs for slower parsing (`Page.find_tables()` default + `benchmarks/table_extraction/`). | Done |
| 15 | 14 | **Persistent sparse index.** Compare a persisted BM25 index with native sparse vectors on the pinned Qdrant version. Production retrieval now uses Qdrant named `dense` + `sparse` IDF vectors in `ekip_documents_hybrid` (`embeddings.migrate_hybrid` migrates legacy collections). | Done |
| 16 | N1 | **Visual page retrieval.** Extend and evaluate the existing ColPali service for scanned pages, charts and tables rendered as images (`VISUAL_DEVICE=cpu` fallback + `evaluate_visual_pages.py`). | Extend |
| 17 | N11 | **Per-page scanned and visual routing.** Make and record a text, OCR or visual decision per PDF page (`routing_method`: `text`/`ocr`/`visual`). | Done |

#### Answer trust

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 18 | 15 | **Confidence and retry.** Combine reranker signals (`RAG_MIN_RERANKER_SCORE=6.62`, `RAG_MIN_RERANKER_MARGIN=0.19`) with the support check. Low confidence or unsupported drafts permit one bounded query rewrite and retry. | Done |
| 19 | 16 | **Sentence-level support.** Check each answer sentence against its cited chunks and flag unsupported claims (`unsupported_sentences`). | Done |
| 20 | 17 | **Claim verification mode.** Classify a submitted claim as `supported`, `contradicted` or `not_found`, with authorized evidence citations (`verify_claim`). | Done |
| 21 | N2 + N16 | **Citation click-through and region highlight.** Open the permitted document version at the cited page and highlight the exact source region (`word_boxes` / quote `coordinates` overlay in `PageImagePreview`). | Done |
| 22 | N3 | **Feedback into evaluation.** Turn thumbs-down reasons and user corrections into reviewable regression candidates (`EvaluationCandidates`, synthetic approval, and `feedback-questions.json` export). | Done |
| 23 | N10 | **Retrieval tracing.** Record a trace per query in PostgreSQL (`RetrievalTrace`) with stage outputs, scores, latency and token counts; persisted Playground traces, 7-day analytics, and configurable retention. | Done |

#### Chat

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 24 | 18 | **Multiple saved conversations.** Create, rename, reopen, and delete distinct `AiConversation` threads while preserving existing history. | Done |
| 25 | 19 | **Follow-up query rewriting.** Use permitted `conversation_context` (up to 6 turns) to turn a follow-up into a standalone query while keeping RBAC enforced. | Done |
| 26 | 20 | **Edit and regenerate.** Branch a conversation from a prior turn with an edited prompt (`POST /ai/conversations/:id/branches`), checking current source access. | Done |
| 27 | 21 | **Token streaming.** Stream tokens from Ollama through FastAPI and Express to React. Resolve citations on completion. Exercise cancellation and interrupted streams and apply current authorization to content shown during streaming. | Done |
| 28 | 22 | **Suggestions and thumbs feedback.** Follow-up explore chips, per-answer `up`/`down` ratings, and consented feedback connected to item 22. | Done |
| 29 | 23 | **Shared conversations.** Share a thread with workspace members (`AiConversationShare`) and recheck the viewer's live document permissions on each turn, withholding restricted turns. | Done |
| 30 | 24 | **Command palette.** `Ctrl/Cmd+K` keyboard launcher filtered to actions available to the current user with focus management. | Done |
| 31 | 25 | **Prompt library.** Save personal and workspace-shared prompts (`SavedPrompt`, `/app/prompts`) and launch them in Ask. | Done |
| 32 | 26 | **Team assistants.** Save a team's system prompt, permitted source scope and model choice. Intersect the assistant's configured scope with the caller's current permissions on every request. | Plan |

#### Capabilities

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 33 | 27 | **Compare two files or versions.** Summarize shared points, differences and conflicting claims side by side with cross-document citations (`POST /ai/compare`, `/app/compare`). | Done |
| 34 | 28 | **Unified router.** Classify questions (`POST /ai/route/classify`) as `documents`, `sql`, or `both` in Ask and execute Documents and SQL in parallel within caller permissions. | Done |
| 35 | 29 | **Spreadsheet querying.** CSV and XLSX ingestion, preview, and exact `sheet_name`/`cell_range` citations are implemented; sandboxed SQL/pandas querying over spreadsheets remains planned. | Extend |
| 36 | 30 | **Knowledge gap detection.** Cluster unanswered questions over the last 90 days (`GET /admin/knowledge-gaps`, `/app/knowledge-gaps`) scoped to manageable departments. | Done |

**Phase exit.** Each retrieval change has an ablation result and a documented decision. Scanned pages have visible outcomes and a validated fallback. Users can manage chat threads and verify citations, and an authorized question can combine document and data evidence.

### Phase 3 · Governance, depth, operations and release (32 items)

#### Security and governance

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 37 | 31 | **Data-extraction guard.** Detect and rate-limit abusive bulk extraction patterns and constrain long verbatim answers. Measure effects on valid quotation-based answers and citations. | Extend |
| 38 | 32 | **Anomaly alerts.** Notify admins of unusual spikes in denied retrievals, off-hours bulk queries and repeated probing. Test tenant-scoped alert routing and actionable event context. | Plan |
| 39 | 33 | **PII masking.** Detect personal data at ingest, answer time or both. Apply viewer-specific masking to answers and excerpts, and verify that protected values stay out of unauthorized previews, traces and cached responses. | Plan |
| 40 | 34 | **SSO and provisioning.** Add OIDC, SAML, group-to-role mapping and lightweight SCIM provisioning. Preserve JWT sessions and test provisioning, deprovisioning and mapping changes. | Plan |
| 41 | 35 | **Request Access.** Offer an access request when relevant content is restricted, without exposing restricted text or metadata. Give the content owner an approval or denial workflow and record the outcome. | Plan |
| 42 | 36 | **Document approval.** Track draft, review and approved states. Keep drafts and review copies out of general indexing and search until approved. Test approvals and transitions for revised versions. | Plan |
| 43 | 37 | **Knowledge subscriptions.** Let authorized users follow documents or topics and receive change notifications. Recheck recipient permissions when sending updates. | Plan |
| 44 | N6 | **Source permission mirroring.** Map Drive file access into EKIP grants during scheduled sync. Test external identities, unmapped grants, source revocation and permission drift with items 11 and 53. | Plan |
| 45 | N7 | **Access audit and over-sharing.** Extend audit data to report effective access, broadly visible documents, stale grants and permission drift. Link findings to the Permission Simulator. | Extend |
| 46 | N14 | **Verified content and ownership.** Let owners verify documents or answers with review dates. Flag expired verification and rank relevant verified content ahead of unverified content within the user's access. Surface review status in the Knowledge Health Center. | Plan |

#### Capabilities

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 47 | 38 | **Deep Research.** Decompose a question, retrieve iteratively and produce a cited report within step and token budgets suited to a 3B model. Verify authorization on each retrieval and show when a budget limits coverage. | Plan |
| 48 | 39 | **Canvas and knowledge editor.** Draft and edit knowledge pages in a side panel. Save pages with ownership and permissions and index eligible versions through the document lifecycle. | Plan |
| 49 | 40 | **Related documents.** Show similar documents beside the current source or citation. Restrict candidate retrieval to documents the viewer can access. | Plan |
| 50 | 41 | **Temporal search.** Answer questions as of a specified date using authorized version history. Cite the version in effect on that date and report gaps in available history. | Plan |
| 51 | 42 | **Multilingual retrieval.** Include Malayalam, English and Malayalam–English code-switching in evaluation. Compare multilingual embeddings and rerankers against the baseline and report quality and VRAM before adopting a replacement. | Plan |
| 52 | 43 | **PPTX, CSV and Markdown import.** Add parsing, validation, citation locations and authorization coverage for each format. Reuse CSV processing from item 35 where applicable. | Plan |
| 53 | 44 | **Scheduled Google Drive sync.** Run periodic sync with file change detection and visible job health on the connector framework. Cover new, updated and removed files, with permission changes handled by item 44. | Extend |
| 54 | N5 | **Connector framework and extra connectors.** Define a common connector interface for discovery, versioning, access metadata and deletion. Deliver a local folder or network share watcher and one further connector from Confluence, Notion or GitHub. | Plan |
| 55 | 45 | **Impact analysis.** When a document changes, identify dependent answers, assistants and related documents using recorded source relationships. Limit results to the viewer's access. | Plan |
| 56 | 46 | **Knowledge Health Center.** Show stale, conflicting, duplicate and unverified documents, plus gaps suggested by unanswered questions. Surface the owners and evidence needed to review each finding. | Plan |
| 57 | N15 | **Multi-document extraction table.** Let users choose documents and fields and return a table with a citation in every populated cell. Mark fields where the permitted documents provide insufficient evidence. | Plan |

#### Operations

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 58 | 47 | **Model Management Dashboard.** List installed Ollama models, switch among approved models and display per-model latency and evaluation results with the matching configuration. | Plan |
| 59 | 48 | **Permission-aware semantic cache.** Scope similar-query reuse by tenant and effective ACL, using a role identifier only when it fully represents access. Include relevant source and model versions, recheck access on hits and invalidate on document updates, deletions and grant changes. Ship after item 11. | Plan |
| 60 | 49 | **LLM request queue.** Prioritize requests and enforce concurrency limits around the single local GPU. Measure queue time, cancellations, memory pressure and behavior during parallel ingestion and chat. | Plan |
| 61 | 50 | **Backup, restore, logging and metrics.** Snapshot PostgreSQL and Qdrant and account for retained source files needed for previews or reindexing. Verify restore on a clean target. Add structured logs and metrics for latency, errors and backlog. | Extend |
| 62 | 51 | **Air-gapped deployment.** Deliver an offline Compose bundle with application images and model files, plus a hardware sizing guide and CPU-only, 6 GB GPU and server profiles. Verify clean installation and representative workflows without internet. | Extend |
| 63 | N13 | **No-egress verification.** Automate a check that startup, ingestion and answering attempt zero connections outside the deployment network in air-gapped mode. Exercise missing model assets and disabled online integrations. | Plan |
| 64 | N8 | **Usage analytics and query history.** Extend current analytics and history with top queries, unanswered rates, latency and per-role usage. Apply admin permissions and retention rules to query-level information. | Extend |
| 65 | N9 | **Scoped public REST API.** Expose documented programmatic access using revocable API keys scoped to a tenant and role permissions. Apply RBAC before retrieval and cover expired or revoked keys in tests. | Plan |

#### Release

| # | Original ID | Feature and acceptance criteria | Status |
| ---: | --- | --- | --- |
| 66 | N12 | **Head-to-head benchmark.** Run EKIP, a naive RAG baseline and one or two self-hosted alternatives on the same corpus, questions and LLM. Report accuracy, citation precision, isolation test results and latency. Record hardware, tuning budgets and any methodological differences. | Plan |
| 67 | 52 | **Publish evaluation and security benchmarks.** Publish reproducible results for retrieval, answer quality and access isolation, including the method, tested scope and limitations. | Plan |
| 68 | 53 | **Release materials.** Complete the report, documentation, demo video, project page and résumé link. Use measured results from the harness and benchmarks, and include the scope and limitations of those measurements. | Plan |

**Phase exit.** Governance flows and operational profiles pass their checks, including restore and no-egress verification. The head-to-head benchmark is reproducible and the release materials cite measured results and their limits.

## Sequence for the next updates

| Update | Work order and scope | Evidence needed to close the update |
| --- | --- | --- |
| **1. Evaluation and permissions** *(Done)* | Built the demo corpus (3), baseline and CI gate (1), expanded isolation tests (2), pre-release PostgreSQL recheck (6), RAG Playground (4), and Permission Simulator (5). | Repeatable fixture evaluation (`ci_eval.yml`), passing tenant/role checks, and zero-LLM simulation verified in tests. |
| **2. Ingest and document lifecycle** *(Done)* | Hardened ingest/prompts (7), moved indexing to durable jobs (8), implemented SHA-256 replacement (9), document editions/supersession/conflicts (10), and durable deletion/revocation propagation (11). | Non-blocking search during ingestion, single active index version across retries/replacements, and deleted/revoked content inaccessible across text and visual paths. |
| **3. Retrieval and citations** | Once item 1 is complete, prototype ColPali and page routing together (16–17) early on the 6 GB target. Run separate comparisons for contextual retrieval, chunking, table extraction and sparse persistence (12–15). Continue with support, confidence, claim verification, region highlights and traces (18–21, 23). | Per-change evaluation results, GPU memory and latency records, a tested fallback and evidence that permitted citation links land at the correct source. |
| **4. Chat and mixed answers** | Build threads before follow-up rewrites, branching and sharing (24–26, 29). Add streaming, suggestions and feedback (27–28, 22), then the palette, prompt library and assistants (30–32). Add comparison, data routing, spreadsheet querying and gap detection (33–36). | A saved thread survives reopening, edited messages branch correctly, shared content follows viewer permissions and one authorized question uses document and spreadsheet or SQL evidence together. |
| **5. Governance and knowledge** | Deliver governance workflows (37–43, 45–46). Build the connector interface (54) before scheduled Drive sync (53) and integrate Drive permission mirroring (44) into the sync release. Add advanced knowledge capabilities and imports (47–52, 55–57). | Approvals gate indexing, source revocation reaches EKIP, and effective-access and knowledge health reports reflect current grants and versions. |
| **6. Operations and release** | Deliver model management, request scheduling, recovery and analytics (58, 60–61, 64), followed by cache and public API gates (59, 65). Bundle and prove offline operation (62–63). Run comparisons before publishing benchmarks and release materials (66–68). | A successful restore, a passing no-egress run, zero unauthorized results in the scoped cache and API tests, and linked benchmark evidence for the report. |

### Evaluation and release gates

- **Freeze the baseline before any Phase 2 index change.** Record the corpus revision, expected sources and claims, model versions, prompts, retrieval parameters and hardware profile. Treat changes to the benchmark corpus as versioned inputs so comparison results stay interpretable.
- **Measure retrieval and answers separately.** Report recall@k against labeled authorized passages, citation precision as the share of citations that support their associated claims, faithfulness as the share of assessed claims supported by retrieved evidence, and abstention rates for answerable and unanswerable questions. Record warm and cold latency, indexing time and peak VRAM where relevant. Repeat model judging and report the run count, mean and spread.
- **Set quality and performance thresholds from the baseline.** Keep deterministic configuration, fixture and authorization regressions in pull-request CI. Run repeated model evaluations with the recorded hardware profile and retain the outputs for each ablation. Require zero observed cross-tenant or cross-role exposure in the test suite.
- **Check lifecycle and authorization end to end.** Exercise changed files, revoked grants, retries and stale index state across ingestion, retrieval, generation, previews and saved answers. Extend these checks to shared threads, connectors, caches and public API calls as those features arrive.
- **Capture release evidence.** For each update, record the revision, install or migration steps, verification commands, measured results and known limits. For persistent-data changes, rehearse a recovery path against a disposable environment before making release claims.

### Decisions to resolve during delivery

| Decision | Evidence to collect before choosing |
| --- | --- |
| Corpus size, judge and quality thresholds | Initial coverage and variance from items 1–3. Include conflicts, access boundaries and unanswerable questions. |
| Parser and sparse index | Quality and latency comparisons from items 14–15, including ACL filtering and deletion tests. |
| Visual execution profile | ColPali peak memory and latency on the 6 GB GPU, plus OCR and text-only behavior on representative PDFs. |
| Extra connector | Prioritize Confluence, Notion or GitHub by target users, permission mapping quality and change/deletion support. |
| Data retention | Decide how long to keep traces, analytics, feedback and shared content based on their intended use and access rules. |
| Benchmark alternatives | Select one or two comparable self-hosted platforms with a feasible common corpus, LLM and tuning protocol. |

### Optional work in cut order

1. Personal Workspace
2. Document Annotations
3. Automations by form
4. Compliance reports
5. MCP server
6. Pinned dashboards
7. RAPTOR summaries
8. Figure captioning
9. Web search toggle, off by default and disabled in air-gapped mode
10. Slack bot
11. Embeddable chat widget

## Documentation updates to ship with each feature

The current product guide above consolidates the shared documentation for this checkout. Apply the following updates to the individual guides as features meet their acceptance criteria, so commands, endpoints and feature claims match what users can run.

| Audience and document | Update to make and when |
| --- | --- |
| **New users** · [README](../../README.md) | Use the current product guide for the quickstart and supported workflows. Add a short sample-data scenario at each release and link the corresponding handbook or evidence. |
| **Project contributors** · [Project Handbook](../01_Project_Handbook.md) | Update the capability inventory, Owner and permission terminology, component map and ownership as features ship. |
| **Maintainers** · [System Architecture](../05_System_Architecture.md) | Update flows for authorization versions, asynchronous ingest, multimodal retrieval, SQL and mixed evidence, connectors and offline deployment at the relevant milestones. |
| **Backend users and maintainers** · [Backend Handbook](../06_Backend_Handbook.md) | Document permission gates by named permission, source policies, audit actions, context authorization, folder permissions and current API contracts. Add each new route, failure case and migration when released. |
| **AI service maintainers** · [AI Handbook](../08_AI_Handbook.md) | Describe the active retrieval baseline, visual routing, support and grounding checks, citation fields, traces and model budgets. Link the ablation that supports each retained index change. |
| **Operators** · [Deployment Handbook](../10_Deployment_Handbook.md) | Use the actual default Compose network and host development override. Add measured hardware sizing, recovery steps, the offline bundle and no-egress verification as those features are ready. |
| **Windows developers** · [Local Running](../../LOCAL_RUNNING.md) | Keep direct process startup, model setup, text-only and GPU profiles, environment variables and smoke checks aligned with the supported runtime. |
| **Frontend developers** · [Frontend README](../../apps/frontend/README.md) | Keep startup and check commands current and point to Ask, citation, sharing and accessibility workflows as they are available. |
| **Contributors and reviewers** · [Contributing](../../CONTRIBUTING.md) · [PR template](../../.github/PULL_REQUEST_TEMPLATE.md) | Ask for the evidence relevant to the change, such as permission cases, benchmark deltas, screenshots or migration and recovery notes. Use sample data in shared artifacts. |
| **Test and benchmark operators** · [SQL fixture instructions](../../apps/ai-service/tests/fixtures/README.md) · [SQL model benchmark](../../apps/ai-service/benchmarks/text_to_sql/README.md) | Update fixture expectations with SQL feature changes. Keep SQL model measurements tied to their own corpus, hardware and settings and publish the RAG methodology with its own baseline. |
| **Project leads** · [Project Progress](PROJECT_PROGRESS.md) · [Project Roadmap](../11_Project_Roadmap.md) | Record what shipped, the tested revision, evidence, open work and the next unmet milestone. Use the stable item numbers in this plan when tracking work. |
| **Report and demo readers** · [Project Report Source](EKIP_PROJECT_REPORT_SOURCE.md) | Refresh the technical report using the current flows and published results. Cite isolation checks, comparison methodology and measured limits in the report, demo and project page. |
