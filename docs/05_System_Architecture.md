# System Architecture

## Overview

EKIP is a local-first web application composed of a React client, Express API,
PostgreSQL, FastAPI AI services, Qdrant, and Ollama. Docker Compose provides a
development stack. Each service can also be run directly on Windows when its
dependencies are installed locally.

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

## Service responsibilities

| Service | Responsibility | Persistent data |
| --- | --- | --- |
| Frontend | Signup, login, unified Ask (streaming answers, documents, SQL, auto-routing, claim verification, saved/branched/shared threads), Prompt Library, Compare documents, RAG Playground, Permission Simulator, Documents, Knowledge Gaps, Evaluation Candidates, Admin Console, `Ctrl/Cmd+K` Command Palette, and integrations | None |
| Backend | Authentication, ranked RBAC, organization/document/data-source APIs, conversations/shares/prompts/feedback, durable ingest & ACL/cleanup/trace-retention workers, AI proxy, Drive integration | PostgreSQL records and retained originals |
| PostgreSQL | Accounts, organizations, workspaces, departments, ranked roles, documents, editions, ingest jobs, cleanup/ACL ops, folder & data-source policies, conversations, branches, shares, saved prompts, retrieval traces, evaluation feedback, audit log, refresh tokens, answer history (28 Prisma models) | Database volume |
| Text AI service | Parsing (PDF/DOCX/XLSX/CSV/TXT), hidden-content/instruction sanitization, PDF table & word-box extraction, structure-aware chunking, optional contextualization, retrieval, reranking, citation-grounded answers, claim verification, comparison, query routing, Playground/Simulator retrieval, NL-to-SQL | Text vectors and payloads in Qdrant |
| Visual AI service | Scanned-page rendering/indexing (`ekip_visual_documents_maxsim`), image-grounded answers, and visual document cleanup | Visual vectors in Qdrant and page images in shared storage |
| Qdrant | Vector collections (`ekip_documents_hybrid`, `ekip_visual_documents`, `ekip_visual_documents_maxsim`) | Qdrant volume |
| Ollama | Local text generation using configurable `LLM_MODEL` (`qwen3.5:4b` default, `llama3.2:3b` fallback, and `qwen2.5-coder:7b` for SQL) | Model volume |

## Request flows

### Signup and login

1. The browser calls the backend.
2. The backend creates organization-scoped records and the initial Admin, or
   verifies login credentials.
3. The backend issues an access token and rotating refresh token. The
   refresh-token hash is stored in PostgreSQL.

### Document upload, replacement, and deletion

1. The browser uploads a supported file to `POST /ai/ingest` (or Drive imports
   after download).
2. The backend authenticates the request, derives tenant and user identity from
   the verified token, checks SHA-256 hash deduplication within scope (returning
   `200` for unchanged indexed content or reusing a matching pending job), saves
   the retained source file, and queues a durable `DocumentIngestJob` (`202 Accepted`).
3. A backend worker claims the job (with lease reclamation and up to 3 attempts),
   forwarding the file, document edition, and access metadata to the AI service.
   Re-indexing and content replacements stage a new `index_version` so the
   previous active version stays searchable until publication succeeds.
4. The AI service parses pages (omitting supported hidden content and
   model-directed instruction spans, extracting PDF tables and word bounding
   boxes, and recording per-page text/OCR/visual routes), splits content into
   structure-aware chunks, creates embeddings, and stores payloads in Qdrant.
   Unresolved scanned PDF pages are forwarded to the visual service.
5. After publishing the new edition (`DocumentVersion`), the worker deletes
   retired vectors, page images, and replaced source files via durable cleanup
   records. Deleting a document removes its PostgreSQL record and queues cleanup
   across all Qdrant collections, page images, and retained files.

### Question answering (Documents and NL-to-SQL)

1. The browser can request document search, SQL, or automatic routing.
   Document Ask uses a streaming POST and also supports ordinary JSON clients.
2. The text service checks the authorized index snapshot, reuses valid cached
   results and queries named dense and sparse vectors with version and access
   filters. Qdrant fuses results before CPU reranking.
3. Ollama streams visible answer tokens. Source tags resolve to authorized
   passages, with sentence overlap and fallback source links for untagged text.
   PDF regions and spreadsheet locations travel with citations.
4. The backend rechecks document permissions and access revisions before
   releasing text and before saving history. The final event carries the
   saved answer, citations and history ID. Search auditing also covers streams.
5. **NL-to-SQL:** For external PostgreSQL sources (`POST /ai/sql/ask`), the
   backend resolves table, column, and row policies into the AI service's
   `sqlglot`-validated, read-only query pipeline (`statement_timeout`, row cap,
   and eligible validation/execution retry).
6. **RAG Playground & Permission Simulator:** Authorized admins can inspect
   retrieval/reranking traces, persisted `RetrievalTrace` runs, and exact prompt
   messages in **RAG Playground** (intersecting caller and selected role scope,
   outside answer history) or run zero-LLM eligibility checks in **Permission
   Simulator**.

When the user has accessible visual-indexed pages, the text service calls the
visual service in parallel and selects the best result by answer presence and
citation count. The visual path is optional and needs GPU/model resources.

## Authorization boundaries

- The backend verifies JWTs and applies permission-gated routes (`PERMISSIONS`
  and `OWNER_PERMISSIONS`).
- Organization/workspace/department/role values used by protected AI operations
  are derived from the verified user, not trusted from arbitrary request data.
- Document listing, preview, deletion, and retrieval are scoped to the user's
  organization, workspace, department(s), and allowed roles. Direct and
  inherited folder grant changes enqueue ACL-revision-guarded `DocumentIndexOperation`
  sync jobs across all Qdrant collections; rendered page-image responses disable
  browser caching.
- Qdrant access filters and active-version filters are applied before passages
  reach ranking or generation, and PostgreSQL grants/access versions are
  rechecked both before generation and before releasing answers, including when
  reading shared conversations, branching turns, or reopening saved retrieval
  traces.
- Google Drive's own sharing rules are not imported as EKIP permissions.
  Imported documents use the EKIP role list selected during import.

## Network addresses

From the browser and host processes, use `localhost` and published ports. From
inside the Compose network, use service names:

| Connection | Compose address |
| --- | --- |
| Backend to PostgreSQL | `postgres:5432` |
| Backend to text AI | `ai-service:8000` |
| Text AI to Qdrant | `qdrant:6333` |
| Text AI to Ollama | `ollama:11434` |
| Text AI to backend | `backend:5000` |
| Text AI to visual AI | `ai-service-visual:8001` |

## Persistence and privacy

Compose named volumes persist the database, vector index, Ollama model data,
and retained uploads across ordinary `docker compose down`. Removing volumes
deletes their contents. Never commit secrets or real private documents to the
repository.
