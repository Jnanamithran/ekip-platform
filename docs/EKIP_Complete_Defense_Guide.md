# EKIP — Complete A-to-Z Technical & Project Defense Guide

> **Purpose:** Everything you need to explain, defend, and answer any question about **EKIP (Enterprise Knowledge Intelligence Platform)** — what it does, how every pipeline works end-to-end, why each technology was chosen over alternatives, what is live vs. stubbed, and crisp answers for project reviewers.

---

## 1. Elevator Pitch (30-Second Summary)

**EKIP** is a self-hosted, local-first, multi-tenant enterprise knowledge platform. Teams upload internal documents (PDF, DOCX, XLSX, CSV, TXT, PPTX, Markdown), connect external PostgreSQL databases or cloud connectors (9 supported), and ask questions in plain language. Every answer is **strictly scoped to the user's live role, department, and workspace permissions *before* retrieval and *re-checked* before release**, with exact inline citations, edition tracking, and local LLM inference via Ollama.

**Core promise:** *"Unauthorized data never reaches the LLM prompt."*

---

## 2. Architecture Overview

| Service | Tech Stack | Port | Responsibility |
|---|---|---|---|
| **Frontend** | React + Vite + Tailwind CSS v4 | `5173` | Chat UI (`/app/ask`), Documents, Compare, Team Assistants, Admin Panel, Permission Simulator, RAG Playground |
| **Backend API** | Node.js 22 + Express + Prisma | `5000` | Auth (JWT, TOTP MFA, SSO/SCIM), RBAC, durable ingestion/ACL queues, audit logging, conversation history, fast-paths |
| **Text AI Service** | Python + FastAPI | `8000` | File parsing, EasyOCR, sanitization, chunking, embeddings (`BAAI/bge-small-en-v1.5` + `Qdrant/bm25`), hybrid retrieval, reranking, Ollama streaming, NL-to-SQL |
| **Visual AI Service** *(optional, GPU)* | Python + FastAPI (`ColPali` + `Qwen2-VL`) | `8001` | Scanned-page multivector indexing & visual Q&A (`vidore/colpali-v1.2`, `Qwen/Qwen2-VL-2B-Instruct`) |
| **Database** | PostgreSQL | `5432` | Users, orgs, workspaces, departments, roles, documents, versions, queues, traces, audit logs |
| **Vector Store** | Qdrant | `6333` | Named `dense` (cosine 384-dim) + `sparse` (IDF BM25) vectors with RBAC payload indexes (`ekip_documents_hybrid`) |
| **Local LLM** | Ollama | `11434` | `qwen3.5:4b` (default), `llama3.2:3b` (fallback), `qwen2.5-coder:7b` (SQL) |

---

## 3. Complete Feature Inventory

### Implemented & Working Today
- **Document Q&A & Ingestion:** PDF, DOCX, XLSX, CSV, TXT, PPTX, Markdown (`.md`, `.markdown`), max 50 MB/file, durable background queue (`DocumentIngestJob`), SHA-256 deduplication, version replacement, edition tracking (`DocumentVersion`), supersession links.
- **Hybrid Retrieval & Reranking:** Pre-retrieval RBAC filter in Qdrant, named `dense` + `sparse` BM25 vectors, Reciprocal Rank Fusion (`k=60`), cross-encoder reranking (`ms-marco-MiniLM-L-6-v2`), completed-answer cache (300s).
- **Grounded Answers & Citations:** Streaming SSE (`token` + `citations`), `[SOURCE N]` inline citations, sentence-level support checking (`unsupported_sentences`), claim verification mode (`supported` / `contradicted` / `not_found`), PDF page previews with quote bounding-box highlights, conflict detection across editions.
- **Ask Fast-Paths (`ai.controller.js`):** Instant replies for simple greetings (`hi`, `hai`, `hello`, etc.) and live PostgreSQLRBAC-filtered listings for *"What documents can I access?"* without burning 17s in Qdrant.
- **Unified Query Router & NL-to-SQL:** Auto-routes between documents and authorized external PostgreSQL sources; `sqlglot` AST validation, table/column/row grants, `READ ONLY` transaction, `statement_timeout`, 100-row cap, sortable tables, charts, CSV export.
- **Document Comparison (`/app/compare`):** Side-by-side comparison of two authorized editions (`shared_points`, `differences`, `conflicting_claims`).
- **Chat Experience:** Saved threads, branching from past prompts, sharing with live viewer permission re-checks, Prompt Library (personal + team), `Ctrl/Cmd+K` Command Palette, Team Assistants, interactive first-time Spotlight Onboarding Tour.
- **Connectors (9 types):** Local folder, GitHub, Google Drive (OAuth + encrypted tokens), Jira, Confluence, Notion, Slack, SharePoint, Dropbox.
- **Security & Auth:** JWT (15m access / 7d rotating refresh), bcrypt + constant-time login lockout (5 fails → 15m), password policy, **offline TOTP MFA** (RFC 6238, pure Node `crypto`, encrypted secret), SSO/SCIM, rate limiting, append-only Audit Log with CSV export (formula-injection safe).
- **Admin & Diagnostics:** Users, Departments, ranked org-wide & department-scoped Roles, Workspace Settings, Model Registry, Search Settings (plain-English + advanced collapsible), Knowledge Gaps, Knowledge Health (modal Review with versions/verification/impact), Evaluation Candidates, Permission Simulator, RAG Playground (direct route `/app/playground`), Document Access Audit.
- **Ops & CI:** Docker Compose (plus `docker-compose.cpu.yml` for no-GPU laptops), Prisma migrations, backup tooling, GitHub Actions CI (`ci.yml`, `ci_eval.yml`, `nl-to-sql-ci.yml`, `visual-ci.yml`, `trigger-site-rebuild.yml`), RAG & Text-to-SQL evaluation harnesses.

### Configuration-Only Stubs (Honestly Labeled "Not Active at Runtime")
Hidden from the main Admin sidebar and marked with amber warning banners if opened directly:
- **Slack Bots** (`SlackBots.jsx`) — stores encrypted config only; no live Socket Mode listener yet.
- **Agent Actions** (`AgentActions.jsx`) — stores HTTP endpoint definitions only; no executor wired yet.
- **Document Sets** (`DocumentSets.jsx`) — stores records only; scoping currently uses folders, roles, and Team Assistants.
- **Token Rate Limits** (`TokenRateLimits.jsx`) — stores quota rules only; not enforced on Ask/Ollama yet.

### Not Implemented / Intentionally Cut
- **Email password reset** (requires SMTP; password reset shows a one-time temporary password in UI).
- **Sandboxed SQL directly over XLSX/CSV files** (spreadsheets currently use row/sheet RAG ingestion).
- **Intentionally cut (not needed for EKIP):** agent workflow builder, knowledge graphs/RAPTOR, code interpreter sandbox, image/voice generation, 90+ connectors, incognito chat (conflicts with auditability), mobile app/widget, Kubernetes/Helm.

---

## 4. End-to-End Document Processing Pipeline

Step-by-step from clicking **Upload** to being searchable:

1. **Upload & Validation (Backend `POST /ai/ingest`)**
   - `multer` accepts files up to **50 MB**.
   - Computes **SHA-256 hash** within scope (filename, uploader, department, folder, role grants).
   - Identical indexed file → returns `200` (skipped). Identical pending upload → reuses existing job.
   - Creates a `DocumentIngestJob` row in PostgreSQL and immediately returns **`202 Accepted`**.
2. **Background Worker Queue (`documentIngestQueue.js`)**
   - Polls PostgreSQL with worker lease reclamation, staged progress reporting, and up to **3 retries** on transient failures.
   - Keeps the previous active version searchable while a new version is indexing (zero downtime!).
3. **File-Type Detection (`ingestion/detector.py`)**
   - Two-stage check: extension allowlist (`.pdf`, `.docx`, `.xlsx`, `.csv`, `.txt`, `.pptx`, `.md`, `.markdown`) **AND** magic-byte signature verification (`%PDF`, `PK\x03\x04`). Blocks renamed/spoofed files.
4. **Parsing & Table Extraction (`ingestion/parsers/`)**
   - PDF: extracts native text, tables (`Page.find_tables()` as structured Markdown + bounding boxes), and normalized `word_boxes` for citation highlighting.
   - XLSX/CSV: preserves `sheet_name` and `cell_range`.
   - DOCX / PPTX / TXT / Markdown: extracts structured content units per page/section.
5. **Scanned-Page OCR & Visual Routing (`pdf_parser.py`)**
   - Pages with **< 20 native characters** and drawing commands try **EasyOCR** (200 DPI, lazy singleton, GPU auto-detect with CPU fallback).
   - If > **`30%`** of pages (`PDF_SCANNED_PAGE_RATIO_THRESHOLD`) remain unresolved, visual-routed pages are forwarded to the optional `ai-service-visual` (**ColPali**).
6. **Sanitization (`ingestion/sanitization.py`)**
   - Strips hidden PDF text, hidden DOCX runs, hidden XLSX sheets/rows/columns, and recognizable prompt-injection spans before chunking.
7. **Chunking (`chunking/structure.py`)**
   - Default **`structure`** strategy: splits at headings, sections, and table rows **without crossing page boundaries**.
   - **100-word child chunks** (20-word overlap) for precise retrieval, linked to bounded **400-word / 12-row parent context** (optionally enabled via `PARENT_CONTEXT_ENABLED=true`).
   - Legacy `sliding` (200/40 words) available via `CHUNKING_STRATEGY=sliding`.
8. **Embedding (`embeddings/embedder.py`)**
   - **Dense:** `BAAI/bge-small-en-v1.5` (384-dim vectors, batched size 64, runs on CPU). Configurable via `EMBEDDING_MODEL`, `EMBEDDING_VECTOR_SIZE`, `EMBEDDING_QUERY_PREFIX`.
   - **Sparse:** `Qdrant/bm25` (FastEmbed, CPUExecutionProvider) for exact keyword/IDF matching.
9. **Qdrant Upsert & RBAC Metadata (`embeddings/service.py`)**
   - Writes batches of 128 points to `ekip_documents_hybrid` with payload: `org_id`, `workspace_id`, `department_id`, `allowed_role_ids`, `uploaded_by`, `version`, `sheet_name`, `cell_range`, `coordinates`.
10. **Atomic Version Switch & Cleanup (`documentIndexOperations.js`)**
    - Once indexing succeeds, swaps the active version pointer atomically in PostgreSQL and queues cleanup of old vectors, page images, and files.
    - Role revocation or deletion increments access version and queues cleanup across Qdrant collections.

---

## 5. End-to-End Question Answering (`Ask`) Pipeline

1. **Auth & Rate Limit:** JWT verified, permissions resolved from PostgreSQL, per-user rate limiter checked.
2. **Fast-Paths:** Simple greetings return immediately; *"What documents can I access?"* queries PostgreSQL via `documentAccessWhere(req.user)` and returns exact filenames in milliseconds.
3. **Follow-up Rewriting:** Rewrites ambiguous follow-ups into standalone search queries using up to 6 prior turns while keeping RBAC enforced.
4. **Routing (optional Auto mode):** Classifies question as `documents`, `sql`, or both using `sql_intent.py` / `/route/classify`.
5. **Pre-Retrieval RBAC Filter:** Builds a mandatory Qdrant filter on `org_id`, `workspace_id`, `department_id`, `allowed_role_ids`, and active version. **Unauthorized vectors are never scored.**
6. **Hybrid Retrieval + RRF:** Runs dense (`bge-small-en-v1.5` with BGE query prefix) + sparse (`Qdrant/bm25`) searches in parallel, fuses with **Reciprocal Rank Fusion (`k=60`)**.
7. **Cross-Encoder Reranking:** Re-scores top candidates with `cross-encoder/ms-marco-MiniLM-L-6-v2` and selects the top context chunks (`MAX_CONTEXT_CHUNKS=5`).
8. **Optional Visual Fallback:** If text confidence is low and visual-indexed pages exist (and visual service is enabled), queries ColPali + Qwen2-VL.
9. **Pre-Answer Authorization Recheck:** Re-verifies caller role/permissions and every context document's access version against PostgreSQL before generating.
10. **Streaming Generation (Ollama):** Streams tokens via SSE (`token` event), hides `<think>` blocks, isolates retrieved chunks as JSON, enforces temperature `0.0`, max `512` tokens.
11. **Citation Extraction & Support Check:** Maps `[SOURCE N]` tags to exact doc/page/sheet/bounding-box coordinates, checks sentence-level support (`unsupported_sentences`), and emits the `citations` SSE event.
12. **Final Release Check & Audit Save:** Re-verifies access one last time before releasing the final payload, caches completed answer (300s), and saves to `AiAnswerHistory`.

---

## 6. Design Decisions: "Why This, and Why NOT the Alternative?"

| Decision | Why We Chose It | Why NOT the Alternative |
|---|---|---|
| **Qdrant** | Native **named dense + sparse vectors** in one collection, fast **payload filtering** for RBAC before search, Rust performance, self-hostable via Docker. | **Pinecone** is cloud-only (breaks local-first/privacy). **Chroma** has weaker sparse/hybrid + production payload filtering. **pgvector** is slower at scale and lacks built-in sparse BM25 multivector ergonomics. |
| **`BAAI/bge-small-en-v1.5` (384-dim)** | Strong retrieval quality for 384 dims, runs fast on CPU, tiny VRAM/RAM footprint so Ollama + reranker fit on a single laptop GPU. Now configurable via `EMBEDDING_MODEL`. | **OpenAI `text-embedding-3`** sends data off-premise and costs money. **768/1024-dim models** triple memory pressure on 6 GB GPUs. **`all-MiniLM-L6-v2`** trails BGE on retrieval benchmarks. |
| **Hybrid Dense + BM25 + RRF** | Dense catches semantic meaning ("vacation" ≈ "PTO"); BM25 catches exact IDs, SKUs, error codes, and names. RRF fuses rankings without fragile score calibration. | **Dense-only** misses exact codes/acronyms. **BM25-only** misses paraphrased questions. |
| **Cross-Encoder Reranker** | Bi-encoders compress a whole passage into one vector; a cross-encoder scores `(query, passage)` jointly, drastically improving top-5 precision. | Running a cross-encoder on the whole corpus is too slow — so we use hybrid search to narrow to ~20 candidates, then rerank. |
| **Ollama (local LLM)** | Zero API cost, complete data privacy, air-gap/offline capable, easy model switching (`qwen3.5:4b`, `llama3.2:3b`, `qwen2.5-coder:7b`). | **OpenAI / Anthropic APIs** send sensitive company docs to third parties and break offline deployments. |
| **Structure-Aware Chunking** | Respects headings, sections, and table rows without splitting mid-page; attaches bounded parent context so the LLM sees complete thoughts. | **Fixed sliding window** cuts sentences and tables in half, destroying context. |
| **PostgreSQL + Prisma** | Strong relational integrity for multi-tenant RBAC, transactions (signup, atomic version swap), durable job queues, and append-only audit logs. | **MongoDB** lacks strong relational joins and transactional guarantees needed for strict RBAC hierarchies. |
| **Pre-Retrieval RBAC + Post-Retrieval Recheck** | Guarantees zero data leakage — unauthorized docs never enter ranking or the LLM prompt, and mid-flight revocations are caught before release. | **Post-filtering** after LLM generation leaks unauthorized info inside the generated answer text. |
| **Node/Express + Python/FastAPI Split** | Node excels at I/O, auth, RBAC, SSE proxying, and Prisma ORM. Python owns the ML ecosystem (`sentence-transformers`, `easyocr`, `sqlglot`, `torch`, `ColPali`). | A pure-Node monolith lacks mature ML/OCR libraries. A pure-Python monolith lacks Prisma's DX and Node's ecosystem for auth/web APIs. |
| **Pure Node `crypto` TOTP MFA** | Zero new npm dependencies, works 100% offline/air-gapped, secrets encrypted with existing AES-256-GCM helper. | **SMS/Email OTP** requires paid external gateways (Twilio/SMTP) and fails offline. |
| **EasyOCR + Optional ColPali** | EasyOCR handles most scanned text cheaply on CPU; ColPali handles complex layouts/charts visually when a GPU is available, and `docker-compose.cpu.yml` skips it cleanly on laptops. | **Tesseract-only** struggles with skewed/complex layouts. **Always-on ColPali** requires a GPU and multi-GB downloads everyone doesn't have. |
| **`sqlglot` AST Validation for NL-to-SQL** | Parses the generated SQL into an AST to strictly allow only `SELECT`, block DDL/DML/system tables/recursive CTEs, and enforce tenant row policies. | **Regex blocking** (`DROP|DELETE`) is trivially bypassed with comments or CTEs. |

---

## 7. Top Reviewer Questions & Confident Answers

1. **Q: How do you prevent data leakage between departments or roles?**
   *A:* Three layers: (1) Mandatory Qdrant metadata filter (`org_id`, `workspace_id`, `department_id`, `allowed_role_ids`) applied **before** vector search; (2) PostgreSQL re-verification of user permissions and every context document's access version **before** generation; (3) Final release check before returning the answer. Even shared conversations re-check the *viewer's* live permissions on every turn.

2. **Q: What happens if a document is deleted or a user's role is revoked?**
   *A:* Access version increments immediately in PostgreSQL (blocking release checks right away), and a background `DocumentIndexOperation` job removes/updates the corresponding vectors in Qdrant, page images, and retained source files.

3. **Q: How do you reduce LLM hallucinations?**
   *A:* Temperature `0.0`, strict grounding prompt isolating context as JSON, `NOT_FOUND` abstention when passages don't support an answer, inline `[SOURCE N]` citations verified against exact chunk text, sentence-level support checking (`unsupported_sentences`), and conflict detection across editions.

4. **Q: Can this run on a laptop without a GPU?**
   *A:* Yes. Dense embeddings (`bge-small-en-v1.5`), sparse BM25 (`Qdrant/bm25`), and the reranker all run on CPU, and `docker-compose.cpu.yml` starts the full stack without `ai-service-visual` (ColPali/Qwen2-VL). Only Ollama benefits from a GPU, and small models like `llama3.2:3b` or `qwen3.5:4b` run on CPU too.

5. **Q: How do you handle prompt injection inside uploaded documents?**
   *A:* Two layers: (1) Parse-time sanitization removes hidden PDF/DOCX/XLSX content and recognizable instruction-override spans; (2) At generation time, retrieved passages are serialized as data inside JSON with explicit system-prompt isolation.

6. **Q: What about your own known limitations / honest gaps?**
   *A:* Being transparent wins trust:
   - Embedder is configurable via env var (`EMBEDDING_MODEL`), though switching dimensions requires re-indexing.
   - Four admin screens (`Slack Bots`, `Agent Actions`, `Document Sets`, `Token Rate Limits`) are config-only stubs hidden from the sidebar and clearly labeled inactive.
   - Password reset uses a one-time UI temp password (no SMTP yet); offline **TOTP MFA** is implemented.
   - Production verification items remaining: live IdP test for SSO/SCIM, backup restore drill, air-gapped no-egress run, and single-GPU load testing.
