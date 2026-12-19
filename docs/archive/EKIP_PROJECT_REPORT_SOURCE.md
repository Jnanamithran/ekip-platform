# EKIP Project Report — Technical Source Pack

> Historical reference. Use the [current roadmap](../11_Project_Roadmap.md) for release status and the [deployment handbook](../10_Deployment_Handbook.md) for setup.

Generated from repository inspection. This is a documentation-only report and does not change application code. Status labels: **Implemented**, **Partial**, **Optional**, **Future**.

## 1. Executive Summary

EKIP (Enterprise Knowledge Intelligence Platform) is a local-first knowledge platform. It combines a React/Vite frontend, an Express/Prisma backend, PostgreSQL, a FastAPI text AI service, Qdrant, Ollama, and an optional visual AI service. Users can create organizations, authenticate, upload supported documents into durable indexing jobs, manage folder/document permissions and editions, ask document or external PostgreSQL questions, receive citation-backed and conflict-aware answers, preview retained originals, debug retrieval/permissions via RAG Playground and Permission Simulator, review append-only audit logs and query analytics, and import Google Drive files. Authorization is enforced in the backend and retrieval layers, not only in the UI.

Core text RAG, Phase 1 trustworthiness/lifecycle features, NL-to-SQL with table/column/row policies, and workspace administration are **Implemented**. Visual document understanding is **Optional** and requires additional compute. Phase 2–3 enhancements and production hardening remain **Future**.

## 2. Project Scope, Goals, and Non-Goals

### Goals
- Organize company documents by organization, workspace, department, and role.
- Answer questions only from content the signed-in user is permitted to access.
- Provide citations that map to document and page metadata.
- Support local development through Docker Compose and direct process startup.
- Keep identity and tenant context derived from verified credentials.

### Non-goals / not claimed
- Production hosting, TLS, backups, scaling, HA, or managed observability.
- Support for formats beyond PDF, DOCX, XLSX, CSV, and TXT.
- Production-grade retrieval evaluation or complete automated integration coverage.
- Import of Google Drive sharing permissions as EKIP permissions.

## 3. Repository and Technology Stack

| Area | Technology | Evidence |
| --- | --- | --- |
| Frontend | React 19, Vite, React Router, Tailwind | `apps/frontend/src/App.jsx`, `package.json` |
| Backend | Node.js, Express, Prisma, PostgreSQL 16 | `apps/backend/src/app.js`, `src/prisma/schema.prisma` |
| Text AI | Python 3.11, FastAPI, sentence-transformers, cross-encoder, sqlglot, Ollama | `apps/ai-service/main.py`, `requirements.txt` |
| Vector DB | Qdrant | `docker-compose.yml`, `docs/08_AI_Handbook.md` |
| Visual AI | FastAPI, ColPali, Qwen2-VL, Pillow | `apps/ai-service-visual/main.py` |
| Evaluation | Python evaluation harness, baseline metrics, demo corpus | `evaluate.py`, `compare_metrics.py`, `baseline/`, `apps/ai-service/tests/fixtures/demo_corpus/` |
| Deployment | Docker Compose, GitHub Actions | `docker-compose.yml`, `.github/workflows/*.yml` |

Repository map:

| Path | Responsibility |
| --- | --- |
| `apps/frontend` | React/Vite user interface |
| `apps/backend` | Express APIs, authentication, Prisma models, integrations |
| `apps/ai-service` | Text document ingestion and RAG API |
| `apps/ai-service-visual` | Optional scanned-page indexing and visual QA |
| `docs` | Architecture, service handbooks, deployment notes, roadmap |
| `docker-compose.yml` | Local multi-service development stack |

## 4. System Architecture and Service Responsibilities

```mermaid
flowchart LR
    U[Browser] --> F[React / Vite :5173]
    F --> B[Express API :5000]
    B --> P[(PostgreSQL :5432)]
    B --> A[Text AI / FastAPI :8000]
    A --> Q[(Qdrant :6333)]
    A --> O[Ollama :11434]
    A -. scanned-page requests .-> V[Visual AI / FastAPI :8001]
    V --> Q
    B -. retained page images .-> F
```

| Service | Responsibility | Persistent data |
| --- | --- | --- |
| Frontend | Signup, login, unified Ask (documents, SQL, auto-routing, claim verification, saved/branched/shared threads), Prompt Library, Compare documents, RAG Playground, Permission Simulator, Documents, Knowledge Gaps, Evaluation Candidates, `Ctrl/Cmd+K` Command Palette, admin screens, integrations | None |
| Backend | Authentication, ranked RBAC, organization/document/data-source APIs, conversations/shares/prompts/feedback, durable ingest & ACL/cleanup/trace-retention workers, AI proxy, Drive integration | PostgreSQL records and retained originals |
| PostgreSQL | Accounts, organizations, workspaces, departments, ranked roles, documents, editions, ingest jobs, cleanup/ACL ops, folder & data-source policies, conversations, branches, shares, saved prompts, retrieval traces, evaluation feedback, audit log, refresh tokens, answer history (28 models) | Database volume |
| Text AI service | Parsing (PDF/DOCX/XLSX/CSV/TXT), sanitization, PDF table & word-box extraction, structure chunking, optional contextualization, retrieval, confidence retry, reranking, grounded generation, sentence support, claim verification, comparison, query routing, Playground/Simulator retrieval, NL-to-SQL | Text vectors and payloads in Qdrant |
| Visual AI service | Scanned-page rendering/indexing (`ekip_visual_documents_maxsim`), image-grounded answers, visual cleanup | Visual vectors in Qdrant and page images in shared storage |
| Qdrant | Vector collections (`ekip_documents_hybrid`, `ekip_visual_documents`, `ekip_visual_documents_maxsim`) | Qdrant volume |
| Ollama | Local text generation using `qwen3.5:4b` (`LLM_MODEL`, fallback `llama3.2:3b`) | Model volume |

Request flows:
- Signup/login: browser calls backend; backend creates organization-scoped records and the protected Owner account, or verifies credentials; issues access and rotating refresh tokens.
- Document upload & lifecycle: browser uploads to `POST /ai/ingest`; backend checks SHA-256 deduplication, retains source files, and queues a durable `DocumentIngestJob` (`202 Accepted`); workers stage a new `index_version`, parse/sanitize content, embed to Qdrant, publish a numbered `DocumentVersion`, and clean up retired assets. Deletion and ACL changes propagate asynchronously across all Qdrant collections and storage.
- Question answering: browser sends question to `POST /ai/ask` (or `POST /ai/sql/ask`); backend forwards active scope and caller context derived from validated token; AI service filters by org, workspace, department, role, and active version before scoring, fuses dense + BM25 via RRF, reranks, verifies PostgreSQL grants, generates grounded/conflict-aware answers, and backend rechecks caller permissions and all context document access versions before release.
- Admin debugging: **RAG Playground** runs role-scoped retrieval traces with temporary tuning (excluded from answer history); **Permission Simulator** reports document/chunk eligibility and exclusion reasons with zero LLM calls.

Authorization boundaries:
- Backend verifies JWTs and applies role-gated routes.
- Organization/workspace/department/role values used by protected AI operations are derived from the verified user, not trusted from arbitrary request data.
- Document listing, preview, deletion, and retrieval are scoped to the user organization and access metadata.
- Qdrant access filters are applied before passages are returned.
- Google Drive sharing rules are not imported as EKIP permissions.
## 5. Data Model and Persistence

Prisma schema: `apps/backend/src/prisma/schema.prisma`. Database: PostgreSQL. Migrations under `apps/backend/src/prisma/migrations/`.

Core entities:

| Entity | Key fields | Notes |
| --- | --- | --- |
| Organization | id, name, owner_user_id | Top-level tenant boundary |
| Workspace | id, org_id, name | Organization-scoped workspace |
| Department | id, workspace_id, name, description, is_default | Document and user scoping boundary |
| User | id, department_id, role_id, email, password_hash, active, failed_login_attempts, locked_until | Authenticated identity |
| OrganizationRole | id, org_id, department_id, name, permissions, is_owner | Organization-wide or department-scoped RBAC role |
| Document | id, department_id, folder_id, filename, file_type, file_hash, status, stage, progress, chunk_count, index_version, access_version, current_version_id, storage_key, uploaded_by, created_at | Document metadata, hash, and processing state |
| DocumentVersion | id, document_id, version_number, index_version, supersedes_version_id, content_hash, status | Numbered publication editions and **Supersedes** lineage |
| DocumentIngestJob | id, document_id, status, stage, attempts, lease_expires_at, last_error | Durable PostgreSQL-backed indexing queue |
| DocumentIndexCleanup | id, document_id, cleanup_payload, status, attempts | Durable cleanup queue for deleted/retired vectors and files |
| DocumentIndexOperation | id, document_id, acl_revision, status | ACL-revision-guarded Qdrant permission sync |
| DocumentFolder / DocumentFolderRoleAccess | id, workspace_id, department_id, parent_id, name / folder_id, role_id | Hierarchical folders and inherited role grants |
| DocumentRoleAccess | document_id, role_id | Role-based document access |
| DataSource / DataSourceTableGrant / DataSourceColumnGrant / DataSourceRowPolicy | id, workspace_id, encrypted credentials, grants, row policies | External PostgreSQL NL-to-SQL configuration and RBAC |
| AuditLog | id, org_id, actor_id, action, resource_type, resource_id, metadata, status | Append-only audit log (enforced by DB migration trigger) |
| UserAuthorizedDepartment | user_id, department_id | Cross-department grants |
| AiRequestProgress | request_id, user_id, stage, created_at | Ask progress tracking |
| AiAnswerHistory | id, request_id, user_id, question, answer, sources, sql, rows, model, has_answer, created_at | Retained document and SQL answer history |
| RefreshToken | id, user_id, token_hash, expires_at, created_at | Hashed rotating refresh tokens |
| IntegrationToken | id, user_id, provider, access_token, refresh_token, expires_at, created_at | Encrypted OAuth tokens |

Relationships enforce organization/workspace/department scoping. `DocumentRoleAccess` allows document-level role grants. `UserAuthorizedDepartment` allows a user to access multiple departments within the same workspace. Migration history indicates incremental feature additions: refresh tokens, document upload status/progress, AI request progress, answer history, user active flag, integration tokens, account lockout, custom roles, department management, authorized departments, and default department.

## 6. Authentication, Authorization, and RBAC

### Authentication
- Access JWTs and rotating refresh tokens.
- Backend verifies access tokens and attaches user, organization, workspace, department, and role information to `req.user`.
- Protected AI requests forward validated identity context to the AI service.
- Password policy and account lockout enforced on credential setting/login.
- Refresh tokens stored hashed; successful refresh replaces previous token.

### Permission catalog
Custom roles (`PERMISSIONS`): `data:query`, `documents:search`, `documents:upload`, `documents:delete`, `documents:reindex`, `documents:manage_access`, `playground:run`, `permissions:simulate_roles`, `permissions:simulate_users`, `drive:connect`, `drive:import`, `users:manage`, `roles:manage`, `departments:manage`, `workspace:manage`, `analytics:view`.

Owner (`OWNER_PERMISSIONS`): all `PERMISSIONS` plus `audit:view`. `is_owner` is derived by comparing the user ID with `Organization.owner_user_id`.

### Roles
Organizations define custom organization-wide or department-scoped roles (`OrganizationRole`) composed from `PERMISSIONS`. Protected routes enforce named permissions (`requirePermission` / `requireAnyPermission`) rather than hardcoded role titles.

### Authorization boundaries
- Backend derives tenant context from verified token, not client payload.
- Document access uses `documentAccessWhere` and `qdrantAccessFilter`.
- Owners and users with `documents:manage_access` can manage broader document access.
- Non-managers are restricted to their own department(s) and allowed roles.

## 7. Backend API Surface

### Authentication and organization
| Method/Path | Purpose |
| --- | --- |
| `POST /organizations` | Create organization, initial workspace/department, first Admin |
| `POST /auth/login` | Verify credentials and issue tokens |
| `POST /auth/refresh` | Rotate refresh token |
| `POST /auth/logout` | Revoke refresh token |
| `GET /auth/me` | Return authenticated identity |
| `POST /auth/change-password` | Change password |

### Admin APIs (`/admin`, authenticated)
| Method/Path | Purpose |
| --- | --- |
| `GET /admin/analytics/queries`, `GET /admin/analytics/retrieval` | Organization 7-day query counts and retrieval trace analytics (`analytics:view`) |
| `GET /admin/knowledge-gaps` | 90-day clustered unanswered questions (`workspace:manage`) |
| `GET /admin/evaluation-candidates`, `GET .../export`, `PATCH .../:id` | Review, approve, and export synthetic feedback evaluation fixtures (`workspace:manage`) |
| `GET /admin/audit`, `GET /admin/audit/export` | Paginated append-only audit log and CSV export (`audit:view`) |
| `GET/POST /admin/users` | List or create users |
| `PATCH /admin/users/:id` | Update user details |
| `POST /admin/users/:id/reset-password` | Reset password |
| `PATCH /admin/users/:id/deactivate` | Deactivate user |
| `PATCH /admin/users/:id/reactivate` | Reactivate user |
| `GET/POST /admin/workspaces` | List or create workspaces |
| `GET /admin/workspaces/:workspaceId` | Workspace dashboard data |
| `PATCH /admin/workspaces/:workspaceId` | Update workspace |
| `GET/POST /admin/departments` | List or create departments |
| `GET/PATCH/DELETE /admin/departments/:id` | Department operations |
| `GET/POST /admin/data-sources`, `DELETE /admin/data-sources/:id` | Manage external PostgreSQL sources |
| `POST /admin/data-sources/:id/test-connection`, `GET/POST .../schema` | Test connection and introspect/refresh external schema |
| `GET/PUT /admin/data-sources/:id/policy`, `POST .../activate`, `POST .../deactivate` | Configure table/column/row policies and activation |

### AI and document APIs (`/ai`, authenticated; plus internal job progress callback)
| Method/Path | Purpose |
| --- | --- |
| `POST /ai/ask`, `POST /ai/route/classify`, `POST /ai/compare` | Query knowledge base (with follow-up context, `verify_claim`, and pre-release recheck), classify Documents/SQL route, or compare two documents |
| `GET/POST /ai/prompts`, `PATCH/DELETE /ai/prompts/:id` | Manage personal and workspace-shared saved prompts |
| `GET /ai/index-scope`, `POST /ai/authorize-context` | Active index scope and pre-generation grant/version recheck |
| `GET /ai/sql/sources`, `POST /ai/sql/ask` | List queryable PostgreSQL sources and run NL-to-SQL |
| `POST /ai/ask/progress`, `GET /ai/ask/progress/:requestId` | Update/get ask progress |
| `GET /ai/history`, `DELETE /ai/history`, `POST /ai/history/:historyId/rating`, `POST /ai/history/:historyId/feedback` | List/clear document & SQL history, rate answers, or submit consented evaluation feedback |
| `GET/POST /ai/conversations`, `PATCH/DELETE /ai/conversations/:id`, `POST /ai/conversations/:id/branches` | Manage saved conversation threads and branch from prior turns |
| `POST /ai/conversations/:id/shares`, `DELETE .../:viewerId`, `GET /ai/shared-conversations`, `GET /ai/shared-conversations/:id` | Share conversations with live per-turn permission checks |
| `GET /ai/playground/options`, `GET /ai/playground/traces`, `GET /ai/playground/traces/:id`, `POST /ai/playground`, `POST /ai/playground/authorize-context` | Role-scoped RAG Playground, saved retrieval traces, and context recheck |
| `GET /ai/permission-simulator/options`, `POST /ai/permission-simulator` | Zero-LLM Permission Simulator |
| `POST /ai/ingest` | Upload and queue document (`202`, or `200` on unchanged SHA-256) |
| `POST /ai/documents/:id/reindex` | Queue durable reindex job (`202`) |
| `GET /ai/documents/:id/versions`, `PATCH /ai/documents/:id/supersedes` | List document editions and link **Supersedes** |
| `POST /ai/documents/:id/progress`, `POST /ai/ingestion-jobs/:id/progress` | Update document/job indexing progress |
| `GET /ai/documents/:id/preview` | Stream authorized retained original |
| `PATCH /ai/documents/:id/access` | Update document access and enqueue ACL sync |
| `GET /ai/folders`, `PATCH /ai/folders/:id/access` | List folders and update inherited folder access |
| `GET /ai/documents/:id/page-image/:page_num` | Stream rendered visual page image (no-cache) |
| `GET /ai/documents` | List authorized documents (cursor-paginated) |
| `DELETE /ai/documents/:id` | Delete document and queue Qdrant/file/image cleanup |
| `GET /ai/health` | Check AI service connection |

Uploads have a 50 MB limit. User and tenant fields come from authenticated context.

### Google Drive APIs (`/integrations`)
| Method/Path | Purpose |
| --- | --- |
| `GET /integrations/google/connect` | Start OAuth connection |
| `GET /integrations/google/callback` | OAuth redirect callback |
| `GET /integrations/google/status` | Check connection status |
| `GET /integrations/google/folders` | List folders |
| `GET /integrations/google/files` | List supported Drive files |
| `POST /integrations/google/import` | Import files with EKIP role access |
| `DELETE /integrations/google/disconnect` | Remove connection |

### Roles APIs (`/roles`)
| Method/Path | Purpose |
| --- | --- |
| `GET /roles` | List roles (permission-gated) |
| `POST /roles` | Create role |
| `PATCH /roles/:id` | Update role |
| `PATCH /roles/:id/reorder` | Reorder role position within hierarchy |
| `DELETE /roles/:id` | Delete role |

## 8. Frontend Application Structure

Frontend routes in `apps/frontend/src/App.jsx`:

| Route | Page/Component | Permission gating |
| --- | --- | --- |
| `/login` | Login | Public |
| `/signup` | Signup | Public |
| `/app` | DashboardLayout | Authenticated |
| `/app/account` | AccountSettings | All authenticated users |
| `/app/ask` | Ask (Documents, SQL, auto-routing, claim verification, conversations) | `documents:search` or `data:query` |
| `/app/prompts` | PromptLibrary | `documents:search` or `data:query` |
| `/app/compare` | CompareFiles | `documents:search` |
| `/app/playground` | RagPlayground | `documents:search` and `playground:run` |
| `/app/permission-simulator` | PermissionSimulator | `documents:search` and the mode grant `permissions:simulate_users` or `permissions:simulate_roles` |
| `/app/upload` | Upload (Documents, folders, versions) | Document management permissions |
| `/app/users` | ManageUsers | `users:manage` |
| `/app/roles` | RoleManagement | `roles:manage` |
| `/app/departments` | DepartmentEdit | `departments:manage` or `workspace:manage` |
| `/app/data-sources` | DataSources | `workspace:manage` |
| `/app/analytics` | Analytics (Query + Retrieval) | `analytics:view` |
| `/app/knowledge-gaps` | KnowledgeGaps | `workspace:manage` |
| `/app/evaluation-candidates` | EvaluationCandidates | `workspace:manage` |
| `/app/audit` | AuditLog | `audit:view` |
| `/app/settings` | WorkspaceSettings | `workspace:manage` |
| `/app/integrations` | Integrations | `drive:connect` or `drive:import` |

Navigation in `apps/frontend/src/lib/nav.js` filters items by user permissions. API client in `apps/frontend/src/lib/apiClient.js` handles access tokens, refresh-token rotation, 401 retry, and multipart uploads. Auth context restores sessions from refresh token.

Frontend components include citation previews (`AnswerResult`, `CitationTab`, `PageImagePreview`, `TextPreviewModal`), document preview components, dashboard chart, and shared UI primitives.
## 9. Text Document Ingestion Pipeline

Supported formats: PDF, DOCX, XLSX, CSV, TXT. Maximum upload size: 50 MB.

Pipeline behavior:
- Backend authenticates and derives tenant identity from the verified token.
- Document metadata is created with processing status, stage, and progress.
- The original file is retained when possible, enabling document preview and citation page rendering.
- Backend forwards file, document metadata, workspace ID, department ID, role IDs, and user ID to AI service.
- AI service parses text (omitting supported hidden content and instruction-like spans), performs EasyOCR fallback for low-text PDFs, chunks content, generates embeddings, and stores vectors in Qdrant.
- Progress is reported back to backend.
- Documents receive access metadata including workspace ID, department ID, allowed role IDs, and active version.
- Durable reindexing, SHA-256 deduplication, and clean version replacement are supported.

Implementation status: **Implemented** for text formats. OCR fallback uses EasyOCR for low-text PDF pages.

## 10. Retrieval, Hybrid Search, and Reranking

Retrieval is hybrid:
- Dense embeddings using `sentence-transformers/all-MiniLM-L6-v2` (384-dim).
- Sparse retrieval using BM25 via `rank_bm25` over authorized chunks.
- Reciprocal Rank Fusion combines dense and sparse rankings (k=60).
- Cross-encoder reranking using `cross-encoder/ms-marco-MiniLM-L-6-v2`.
- Results are filtered by Qdrant access payload and active version before scoring.

Access filtering:
- `organization_id` equals user organization.
- `workspace_id` equals user workspace.
- `department_id` equals user department or authorized departments.
- `allowed_role_ids` intersects user role.

Retrieval parameters:
- Top K candidates.
- Reranking candidate pool.
- RRF constant.
- Embedding and reranker model identifiers.

Status: **Implemented**.

## 11. Answer Generation and Citation Verification

Answer generation uses Ollama model `qwen3.5:4b` (`LLM_MODEL`, fallback
`llama3.2:3b`) at `http://localhost:11434` by default. The service:
- Builds a context from reranked passages.
- Generates an answer grounded in retrieved context.
- Selects verbatim supporting quotations from context.
- Extracts citations from generated text.
- Verifies citation text against supporting quotations.
- Returns sources with document ID, filename, page number, and text.
- Handles no-answer cases when evidence is insufficient.
- Stores answer history and query progress.

Status: **Implemented**. Quality depends on model, prompt, and document content. Citation verification is rule-based and should not be assumed to catch every unsupported claim.

## 12. Optional Visual Document Understanding

The visual service is separate and optional. It supports:
- Listing visual collections.
- Indexing scanned PDF pages.
- Querying visual pages with ColPali.
- Generating image-grounded answers with Qwen2-VL.
- Rendering and previewing page images.
- Forwarding selected text queries to visual endpoints when the primary text path finds no answer.

Runtime requirements:
- GPU recommended.
- ColPali and Qwen2-VL models.
- Shared storage for page images.
- Additional latency and memory.

Status: **Optional**. Text path remains the default.
## 13. Document Lifecycle and Access Management

Implemented lifecycle operations:
- List authorized documents with metadata.
- Preview retained original document.
- Render page images for visual citations.
- Delete document and indexed data.
- Reindex document.
- Update document access metadata.
- Track processing status, stage, and progress.

Access management:
- Documents have department, workspace, and allowed role IDs.
- Access updates can change role access.
- Authorization is enforced on list, preview, delete, reindex, and access update.
- Owners or users with `documents:manage_access` can manage access beyond their own grants.

Status: **Implemented**.

## 14. Google Drive Integration

Backend supports Google Drive OAuth and file import:
- OAuth authorization and callback.
- Encrypted token storage.
- Connection status.
- Folder and file listing.
- Import of supported file types into EKIP.
- Role access assignment at import.
- Disconnect.

Important boundary: Google Drive sharing permissions are not imported as EKIP permissions. Imported files receive EKIP role access selected by the importing user.

Status: **Implemented / Partial**. Core flows are implemented; frontend coverage and operational validation may vary.

## 15. Deployment and Runtime Configuration

Docker Compose services:
- PostgreSQL 16 (`postgres:16.16-alpine`)
- Qdrant (`qdrant/qdrant:v1.20.0`)
- Ollama (`ollama/ollama:0.40.21`)
- Backend
- Frontend (Vite build served via nginx)
- AI service
- Visual AI service (optional, `ai` profile)

Ports (internal to Compose network for DB/Qdrant/Ollama by default; exposed via `docker-compose.dev.yml`):
- Frontend 5173
- Backend 5000
- AI service 8000
- Visual AI service 8001
- Qdrant 6333 (dev override)
- PostgreSQL 5432 (dev override)
- Ollama 11434 (dev override)

Environment configuration:
- Backend: database URL, JWT secret, AI service URL, Google OAuth, encryption, storage path.
- AI service: Qdrant URL, Ollama URL, model names, reranker model.
- Visual service: model names, Qdrant URL, page image storage.
- Frontend: API base URL.

Status: **Implemented** for local development. Production deployment is **Future**.

## 16. Security Controls and Privacy Boundaries

Controls:
- JWT-based authentication.
- Refresh token rotation and revocation.
- Password policy and account lockout.
- Role-based permission checks.
- Tenant-scoped data access.
- Qdrant payload filtering.
- Encrypted Google OAuth tokens.
- 50 MB upload limit.
- Retained original document access checks.

Privacy boundaries:
- Questions and answers are stored as answer history.
- Uploaded documents are processed and indexed.
- Visual page images may be retained for visual citations.
- Google Drive files are imported into EKIP; Drive permissions are not mirrored.
- Local Ollama keeps generation local by default.

Status: **Implemented / Partial**. Production hardening is **Future**.
## 17. Testing, CI, and Quality Gates

Backend tests:
- Jest and supertest suites (`apps/backend/tests/`) with Prisma migrations against PostgreSQL and `oxlint` linting.
- Coverage includes auth, RBAC, organization, user, department, role, document access/folders/context/pagination/reindex/deletion, Playground, Permission Simulator, data sources, audit logs, analytics, answer history, and integrations.

Frontend tests & checks:
- `oxlint`, Vite production build, and Node built-in tests (`apps/frontend/tests/`).

AI & evaluation tests:
- `apps/ai-service/tests/`: `flake8` lint and `pytest` unit/integration coverage (including RBAC leakage, demo corpus, ingest sanitization, grounding, SQL validation/tenant policies, and PostgreSQL schema tests).
- `apps/ai-service-visual/tests/`: CPU pytest suite.
- RAG evaluation gate: `evaluate.py`, `compare_metrics.py`, `test_evaluate.py`, `question_set.json`, and `question_set_versions.json`.

CI workflows: `.github/workflows/ci.yml`, `ci_eval.yml`, `nl-to-sql-ci.yml`, `visual-ci.yml`.

Status: **Implemented (Phase 1 gates) / Partial (live GPU & end-to-end coverage)**. Unit, fixture, and PostgreSQL integration suites run in CI; live GPU visual tests and end-to-end browser tests remain incomplete.

## 18. Observability, Limitations, and Risks

Observability:
- Health endpoint at `GET /ai/health`.
- Document and ask progress tracking.
- CI test results.

Limitations:
- Only PDF, DOCX, XLSX, CSV, TXT are supported.
- Visual service is optional and GPU-dependent.
- OCR quality varies by document and runtime dependencies.
- Citation verification is rule-based.
- No production deployment hardening.
- Answer history and uploaded content are retained locally.
- Google Drive permission mirroring is not implemented.

Risks:
- Model availability and memory constraints.
- Vector store and database backup not configured.
- Token storage and encryption key management require production review.
- Access filter correctness is critical.
- Large file uploads and concurrent indexing may affect performance.

Status: **Partial**.

## 19. Roadmap and Future Work

Likely future work based on repository structure and docs:
- Production deployment hardening and managed observability.
- Expanded document formats and connector support.
- Stronger evaluation and regression testing for retrieval/generation.
- Visual service productionization.
- Google Drive permission import or richer sync.
- Additional admin analytics and audit logs.
- Improved citation confidence and answer quality metrics.

Status: **Future**.

## 20. Appendix: Evidence Index, Status Labels, and File Inventory

### Status labels
- **Implemented**: Present and operational in repository.
- **Partial**: Present but incomplete or not fully validated.
- **Optional**: Available behind additional runtime requirements.
- **Future**: Not implemented or not production-ready.

### Key evidence files
| File | Evidence for |
| --- | --- |
| `README.md` | Product overview and service map |
| `FEATURES.md` | Current implemented feature inventory |
| `docs/05_System_Architecture.md` | Architecture and data flow |
| `docs/08_AI_Handbook.md` | Text/visual ingestion, retrieval, generation, NL-to-SQL |
| `docs/06_Backend_Handbook.md` | Backend APIs and RBAC |
| `docs/10_Deployment_Handbook.md` | Local deployment and ports |
| `docs/11_Project_Roadmap.md` | High-level roadmap |
| `docs/EKIP_Documentation_and_Update_Plan.md` | 68-item milestone plan and update guide |
| `apps/backend/src/prisma/schema.prisma` | Data model |
| `apps/backend/src/app.js` | Backend route mounting |
| `apps/frontend/src/App.jsx` | Frontend routes |
| `apps/frontend/src/lib/nav.js` | Navigation gating |
| `apps/ai-service/main.py` | Text AI entry point |
| `apps/ai-service-visual/main.py` | Visual AI entry point |
| `docker-compose.yml` | Service topology |
| `.github/workflows/ci.yml` | CI and quality gates |

### File inventory summary
| Area | Representative files |
| --- | --- |
| Backend | `apps/backend/src/app.js`, `src/prisma/schema.prisma`, `src/auth/*`, `src/middleware/*`, `src/routes/*`, `src/services/*` |
| Frontend | `apps/frontend/src/App.jsx`, `src/lib/*`, `src/pages/*`, `src/components/*` |
| AI | `apps/ai-service/main.py`, `apps/ai-service-visual/main.py` |
| Docs | `docs/*.md` |
| Infra | `docker-compose.yml`, `.github/workflows/ci.yml` |

### Unverified areas
- Live runtime behavior, model loading, and end-to-end query latency.
- Production deployment, backups, and observability.
- Full automated test coverage and edge-case behavior.
- Visual service GPU performance.
- Google Drive import operational validation.
