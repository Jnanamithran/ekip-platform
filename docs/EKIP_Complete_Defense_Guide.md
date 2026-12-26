# EKIP — Complete A-to-Z Technical & Project Defense Guide

> **Purpose.** Explain what EKIP does, how it runs, why each important technology was chosen, and what the project has actually verified. Use this guide for setup, architecture review, a live demo, or project defense.

**Scope.** This guide describes the current source tree, including work in the checkout that may be ahead of the deployed site. The code, dependency manifests, and Compose files determine runtime behavior. The public repository and upstream references explain the project and its dependencies. EKIP's root license covers the project's own distribution terms. Review the linked model cards and dependency licenses when redistributing weights or images. [Public EKIP repository](https://github.com/Jnanamithran/ekip-platform) · [Repository license](../LICENSE)

## Contents

1. [Elevator pitch](#1-elevator-pitch)
2. [Architecture and ownership](#2-architecture-and-ownership)
3. [Feature inventory](#3-feature-inventory)
4. [Models and why they are used](#4-models-and-why-they-are-used)
5. [Libraries and dependencies](#5-libraries-and-dependencies)
6. [End-to-end document processing](#6-end-to-end-document-processing)
7. [Ask, retrieval, and citations](#7-ask-retrieval-and-citations)
8. [Orchestration and online search](#8-orchestration-and-online-search)
9. [Structured data, comparison, and visual retrieval](#9-structured-data-comparison-and-visual-retrieval)
10. [Permissions, authentication, and privacy](#10-permissions-authentication-and-privacy)
11. [Connectors and synchronization](#11-connectors-and-synchronization)
12. [Install, operate, and troubleshoot](#12-install-operate-and-troubleshoot)
13. [APIs, data contracts, and repository map](#13-apis-data-contracts-and-repository-map)
14. [Evaluation and verified results](#14-evaluation-and-verified-results)
15. [Known gaps and deployment acceptance](#15-known-gaps-and-deployment-acceptance)
16. [Demo, reviewer questions, and glossary](#16-demo-reviewer-questions-and-glossary)

## 1. Elevator pitch

**EKIP means Enterprise Knowledge Intelligence Platform.** It is a self-hosted, local-first workspace for finding answers in internal documents and authorized structured data. A user can upload a policy, connect a supported source, or query a permitted PostgreSQL database. Document answers cite the passages, pages, editions, and spreadsheet locations that the viewer can open.

Its central design decision is to **apply access control before retrieval and recheck live access before releasing evidence**. PostgreSQL stores the authoritative grants and publication state. Qdrant retrieves matching passages inside that scope. Ollama runs the default language models locally. The optional visual service handles PDF pages that need image-based retrieval. [README](../README.md) · [Authorization code](../apps/backend/src/services/documentAuthorization.js) · [Scoped retrieval](../apps/ai-service/retrieval/rbac_filter.py)

**Example.** An employee asks how many remote-work days the current policy allows. EKIP searches the readable edition, reranks candidate passages, and returns an answer with a citation and any approval condition. If a readable source lacks an answer, the employee can request access without being told which restricted files exist. [Document Ask controller](../apps/backend/src/controllers/ai.controller.js) · [Access requests](../apps/backend/src/controllers/accessRequests.controller.js)

## 2. Architecture and ownership

```mermaid
flowchart LR
    U["Browser"] --> F["React app / Nginx :5173"]
    F --> B["Express API :5000"]
    B --> P[("PostgreSQL :5432")]
    B --> A["Text AI :8000"]
    A --> B
    A --> Q[("Qdrant :6333")]
    A --> G["Ollama queue :11435"]
    G --> O["Ollama :11434"]
    A -. "Optional PDF pages" .-> V["Visual AI :8001"]
    V --> Q
    B --> S[("Retained uploads")]
    V --> S
    A -. "Authorized read-only SQL" .-> D[("Connected PostgreSQL")]
```

| Component | Owns | Where data lives |
| --- | --- | --- |
| Browser app | Sign-in, Ask composer, SSE display, documents, dashboards, previews, charts, and navigation | Browser session and preferences. Authoritative state lives on the server |
| Express API | Authentication, authorization, tenant policies, connector calls, model configuration, provisioning, worker coordination, and final response checks | PostgreSQL and retained uploads |
| PostgreSQL | Organizations, workspaces, departments, roles, grants, users, document metadata and editions, queues, model configuration, history, traces, and audit | `postgres_data` |
| Text AI | Detection, parsing, OCR, chunking, embedding, filtered retrieval, reranking, grounding, SQL, and private inference requests | Searchable text and payloads in Qdrant, model assets in the Hugging Face cache |
| Qdrant | Derived dense, sparse, and visual indexes with search metadata | `qdrant_data`. PostgreSQL remains authoritative for live permissions and publication |
| Ollama queue | Orders text inference requests and forwards streamed responses | In-process wait queues |
| Ollama | Loads and serves local language model weights | `ollama_data` |
| Visual AI | Page rendering, image embedding, image search, and image-grounded generation | Qdrant for page vectors, shared uploads storage for rendered pages |
| Marketing website | Public overview, demo, and installation documentation at `/docs/` | Static Vite output from `apps/website`. It is separate from the signed-in browser app |

The reference stack uses Node.js 22, Python 3.11, PostgreSQL image `16.16-alpine`, Qdrant image `v1.20.0`, and Ollama image `0.40.24` as declared in the current files. Compose starts a one-shot Prisma migration container after PostgreSQL is healthy. The API waits for successful migration, and the app container waits for API health. Native development uses Vite on port 5173. The Compose app serves its built files from Nginx on that port. [Compose file](../docker-compose.yml) · [Backend Dockerfile](../apps/backend/Dockerfile) · [Frontend Dockerfile](../apps/frontend/Dockerfile) · [Docker startup order](https://docs.docker.com/compose/how-tos/startup-order/)

### Why this split

- **React, Express, and FastAPI.** React owns interactive browser state. Express owns the account, tenant, and authorization boundary. Python keeps parsing, OCR, ML inference, and SQL analysis close to the libraries they use. The cost is an internal service contract that must be versioned and tested.
- **PostgreSQL and Qdrant.** Relational transactions fit role assignment, leases, editions, and audit. Qdrant fits named dense and sparse vectors, metadata filters, and page multivectors. A single relational store with pgvector could simplify operations, but would require designing equivalent sparse retrieval, fusion, and visual indexing. A hosted vector service changes the deployment and data-residency boundary. [Qdrant hybrid queries](https://qdrant.tech/documentation/search/hybrid-queries/) · [Qdrant filtering](https://qdrant.tech/documentation/search/filtering/)
- **Local first.** Locally served weights eliminate a hosted model endpoint from the default Ask path and keep inference under the operator's control. Local hardware, storage, patching, power, and availability still have costs. Optional cloud connectors, identity providers, and external generation are separate egress decisions.

## 3. Feature inventory

| Area | Behavior in the current source |
| --- | --- |
| Documents | Upload supported files or folders, track processing, preview retained files, assign role and folder access, re-index, replace, retire, and link editions with **Supersedes** |
| Approval and governance | Draft submission and review, document and answer verification with review dates, knowledge health, conflict review, document impact, subscriptions, and access requests |
| Ask | Document questions, model/source selection within grants, progress, cited answers, claim verification, bounded Research, historical mode, readings of evidence, and personal-data masking |
| Conversation | Saved chats that reopen on refresh, access-filtered answer history, branching, shared conversations, recaps, project defaults, personal instructions, Prompt Library, scoped Team Assistants, and a command palette |
| Structured data | Natural-language queries over authorized connected PostgreSQL. A separate Spreadsheet Query tool executes restricted read-only SQL over retained CSV/XLSX files. Extract-table and Compare cover other document workflows |
| Administration | Owner and ranked roles, departments, workspace settings, models/providers, registration of data sources, query history, analytics, knowledge gaps, feedback/evaluation candidates, and audit |
| Debugging | Permission Simulator checks document eligibility and matching passages without generating an answer |
| Integrations | Nine source connector types, optional Drive OAuth, scoped Public Ask API keys, SSO and SCIM, and policy-gated external generation providers |
| Operations | Docker Compose, native Windows development, persistent storage, backup/restore and air-gapped tooling, evaluation harnesses, and protected metrics |
| UI and website | Permission-aware routes, onboarding, themes, an interactive public citation example, and written installation and operations documentation with browser-side search |

See the [frontend route and navigation catalog](../apps/frontend/src/lib/nav.js), [backend routers](../apps/backend/src/routes), [Prisma data model](../apps/backend/src/prisma/schema.prisma), and [feature inventory](../FEATURES.md). The source defines each permission and entry point.

### Configuration-only and optional features

| Item | Current behavior |
| --- | --- |
| Slack Bots | Stores administrative configuration. The scheduled Slack source connector has a separate, active ingestion path for a selected channel |
| Agent Actions | Stores action definitions. Ask and Team Assistants have no wired HTTP action executor |
| Document Sets | Stores sets and members. Ask scopes content with live permissions, folders, selected sources, projects, and Team Assistant documents |
| Token Rate Limits | This admin configuration is inactive in Ask. Express request limits and Model Registry usage reservations are separate active controls |
| Public web search | Provider adapters and settings exist in the source. The current Ask flow rejects public web search. See [Orchestration and online search](#8-orchestration-and-online-search) |
| Visual retrieval | Runs when the visual service, model assets, and a suitable device are configured |
| External model generation | Requires permitted provider, model, role, and document-egress policy. The default model path is local |
| SSO and SCIM | Implementation is available. Each organization needs an IdP configuration and a target-environment verification run |

[Admin module controller](../apps/backend/src/controllers/adminModules.controller.js) · [Model registry service](../apps/backend/src/services/modelRegistry.js) · [SSO and SCIM](SSO_and_SCIM.md)

## 4. Models and why they are used

A model's role matters more than its brand. EKIP embeds passages for search, reranks a bounded candidate set, and generates answers from selected evidence. Each stage uses a different artifact and can be evaluated separately. Model names below are the exact application identifiers. The descriptions of capabilities come from the model publishers. Runtime choices come from the source.

| Stage | Model or artifact | What EKIP uses it for and why |
| --- | --- | --- |
| Document generation | `qwen3.5:4b` | Default Ollama model for text answers and several helper prompts. The 4B tier targets practical local inference. EKIP's document prompt supplies text evidence even though the model family also supports images. [Ollama tag](https://ollama.com/library/qwen3.5:4b) · [Qwen model card](https://huggingface.co/Qwen/Qwen3.5-4B) |
| Local fallback | `llama3.2:3b` | Built-in fallback when the primary local tag is unavailable, with a separate supported model size and memory profile. Team Assistants can choose the configured default or fallback. [Ollama tag](https://ollama.com/library/llama3.2:3b) |
| Query routing, rewrite, research planning, recap | Usually `LLM_MODEL` through the shared generator | Bounded classification, rewriting, decomposition, and summarization use task-specific prompts. PostgreSQL intents have a separate `INTENT_MODEL` override. The code validates model output before acting on it |
| Contextual ingestion | `llama3.2:3b` by default for `CONTEXTUALIZATION_MODEL` | Experimental retrieval-only context line using nearby passages. Disabled by default to avoid per-chunk model latency. The current normal chunk path already supplies `retrieval_text`, which takes precedence when encoding and reranking. See [document processing](#6-end-to-end-document-processing) |
| PostgreSQL query generation | `qwen2.5-coder:7b` | Default `SQL_MODEL`, chosen from a code-oriented family. The independent runtime validation and database connection enforce policy. The repo benchmark recommends trying `qwen2.5-coder:3b` on tested 6 GB-class hardware. [Ollama tag](https://ollama.com/library/qwen2.5-coder:7b) · [SQL benchmark](../apps/ai-service/benchmarks/text_to_sql/README.md) |
| Dense passage and query encoding | `BAAI/bge-small-en-v1.5` | English bi-encoder, 384 dimensions, CPU, batch 64 by default. A compact index and compatible inference cost suit a single host. The query instruction is only on queries by default. [Model card](https://huggingface.co/BAAI/bge-small-en-v1.5) |
| Sparse lexical scoring | `Qdrant/bm25` | FastEmbed builds sparse lexical vectors on CPU. The Qdrant IDF modifier supplies corpus term weighting. This complements semantic retrieval for terms like file codes, names, and error identifiers. [Artifact card](https://huggingface.co/Qdrant/bm25) |
| Cross-encoder reranking | `cross-encoder/ms-marco-MiniLM-L-6-v2` | Scores each query-passage pair jointly on CPU. Bounded to at most 30 candidates in standard Ask, batched in groups of 16, with a 512-token pair budget and raw logits. [Model card](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) · [Sentence Transformers cross-encoders](https://sbert.net/docs/cross_encoder/usage/usage.html) |
| Optional multilingual dense encoder | `intfloat/multilingual-e5-small` | Tested in the repo on English, Malayalam, and code-switching. The supported E5 family uses separate `query: ` and `passage: ` prefixes. E5 small keeps the 384-dimensional shape, with a different embedding space. [Model card](https://huggingface.co/intfloat/multilingual-e5-small) |
| Optional multilingual reranker | `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` | Repo-tested pairing with E5 small. A multilingual reranker helps after the correct evidence reaches the candidate set. Calibrate its raw score thresholds on representative data. [Model card](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1) · [Local benchmark](../apps/ai-service/benchmarks/multilingual/README.md) |
| OCR | EasyOCR reader for `["en"]` | Recovers usable text from rasterized PDF pages. The current text service requests CPU OCR. OCR language coverage is independent of the selected text encoder. [EasyOCR](https://github.com/JaidedAI/EasyOCR) |
| Visual retrieval | `vidore/colpali-v1.2` | Encodes page images and questions into sets of 128-dimensional token vectors. This preserves signal from layout and imagery, with more storage and compute per page. [Model card](https://huggingface.co/vidore/colpali-v1.2) |
| Visual generation | `Qwen/Qwen2-VL-2B-Instruct` or `Qwen/Qwen2-VL-7B-Instruct` | Qwen reads selected authorized page images and identifies evidence pages for visual citations. The optional visual service selects 2B for its low and medium profiles and 7B for its high profile. The Ollama text model has its own settings. [2B model card](https://huggingface.co/Qwen/Qwen2-VL-2B-Instruct) · [7B model card](https://huggingface.co/Qwen/Qwen2-VL-7B-Instruct) |

[Generation defaults](../apps/ai-service/generation/generator.py) · [Encoder configuration](../apps/ai-service/embeddings/embedder.py) · [Reranker configuration](../apps/ai-service/reranking/reranker.py) · [Visual models](../apps/ai-service-visual/visual)

### Installing and approving Ollama models

| Path | Use and requirements |
| --- | --- |
| Compose CLI | Use the [installation commands](#clean-local-setup) against the running `ollama` service. `ollama list` verifies the installed tag and shows its ID and size. The `ollama_data` volume retains the installed weights |
| Saved provider | In **Admin Console → Models → Providers**, use **Test & discover** to list available models. An approved local Ollama provider also offers **Pull model** for an exact tag. The AI service waits for the pull and then reads the provider's inventory. Use `http://ollama:11434` for the direct provider inside the Compose network |
| Live-progress pull | In **Admin Console → Models → Local inventory and benchmarks**, use **Pull or upgrade Ollama model** and choose a preset or enter an exact tag. The UI shows Ollama's streamed status and byte counts when supplied. The Express service connects directly to Ollama via its own `OLLAMA_URL`, which defaults to `http://localhost:11434`. Base Compose configures the AI service's inference URL separately and supplies no Ollama URL to Express. Use the CLI in the base stack, or set the backend's `OLLAMA_URL` to the direct internal `http://ollama:11434` service in a deployment override |

An installed tag is a weight artifact. To offer it in Ask, use an enabled Model Registry entry with the appropriate role access, or configure the built-in local model's approved tags in the AI service. The configured local default and fallback are approved automatically. Additional built-in tags go in `LLM_APPROVED_MODELS` as a comma-separated list. Pass the variable to the AI service when using a Compose override and recreate that service to apply it. Check the local inventory, confirm the model is available to an intended viewer, and answer a sample question with a source citation. [Model Registry UI](../apps/frontend/src/pages/ModelRegistry.jsx) · [Local dashboard UI](../apps/frontend/src/pages/Models.jsx) · [Approved model configuration](../apps/ai-service/generation/configuration.py)

Ollama's pull operation downloads or updates weights. Keep the exact tag and installed digest with your evaluation results because pulling an existing tag can update its contents. Prepare weights and other artifacts before isolating an offline deployment. [Ollama pull API](https://docs.ollama.com/api/pull) · [Air-gapped deployment](13_Air_Gapped_Deployment.md)

### Switching models and explaining the tradeoff

1. **Generation-only switch.** Pull the approved Ollama tag or have a workspace admin register an eligible provider. Review model identity, role access, prompt behavior, latency, and answer quality. The same search index can continue to supply passages.
2. **Reranker-only switch.** Set `RERANKER_MODEL` with both `RERANKER_REWRITE_SCORE` and `RERANKER_MIN_SCORE` for a custom model. The live defaults for MiniLM are `-2.5` and `-6`. These are logits, with larger values representing stronger scores on that model's scale. Calibration and request budgets matter more than carrying a threshold from another model.
3. **Encoder or indexed passage-prefix switch.** Set `EMBEDDING_MODEL` and `EMBEDDING_VECTOR_SIZE` consistently. Benchmark and build all vectors with the new encoder and passage format in separate storage before switching traffic. Rebuild even when dimensions match. The encoder and ingestion-time collection checks detect incompatible dimensions. A change in shape or representation needs a planned migration.
4. **External providers.** The registry supports Ollama, OpenAI-compatible servers, OpenAI, Gemini, and Anthropic. Role restrictions, approved origins, model budgets, and workspace policy govern which models receive internal excerpts. Cloud generation can add capacity or model choice and changes latency, credentials, data handling, and operating cost. [Provider adapter](../apps/ai-service/generation/providers.py) · [Ask settings and egress policy](../apps/backend/src/services/askSettings.js)
5. **Reproducibility.** Record the model tag and installed digest, encoder and reranker, runtime configuration, fixture, and hardware. Registry evaluation imports are matched to a runtime configuration fingerprint. A tag or parameter count alone cannot explain a benchmark result. [Model dashboard](Model_Dashboard.md) · [Runtime fingerprint](../apps/ai-service/generation/configuration.py)

## 5. Libraries and dependencies

### Application and website

| Package or runtime | Use |
| --- | --- |
| React and React DOM 19, React Router DOM 7 | Stateful browser views and routes. Server-side authorization governs data access independently of navigation |
| Vite 8 and `@vitejs/plugin-react` | Development server and production bundles. The website build has separate home and documentation HTML entries |
| Tailwind CSS 4, `@tailwindcss/postcss`, `@tailwindcss/vite` | Utility CSS and theme tokens. The app uses the PostCSS integration, and the website uses the Vite integration |
| Motion, Lucide React, Fontsource | UI animation, icons, and bundled typefaces. The app includes Geist, Geist Mono, Inter, JetBrains Mono, and Plus Jakarta Sans in its dependency set |
| `qrcode` | Renders the authenticator enrollment QR in the app |
| Simple Icons and FormKit AutoAnimate | Website logos and transitions. Google Drive uses Google's supplied color mark, and the center mark is EKIP's own asset |
| Node's test runner, React types, and Oxlint | Frontend checks and editor tooling. Jest and Supertest cover backend modules and HTTP routes |
| Nginx | Serves the app bundle in Docker. The Vite dev server is the local development alternative |

[App manifest](../apps/frontend/package.json) · [Website manifest](../apps/website/package.json) · [Website build inputs](../apps/website/vite.config.js) · [Vite multi-page builds](https://vite.dev/guide/build.html#multi-page-app)

### API and data

| Package or runtime | Use |
| --- | --- |
| Express 4, Helmet, CORS, Express Rate Limit | HTTP routes, response headers, configured browser origins, and process-local quotas |
| Prisma Client and Prisma CLI, `pg` | First-party PostgreSQL models and migrations, plus driver-level access for database connector operations |
| `bcryptjs`, `jsonwebtoken`, Node `crypto` | Password hashing, signed access tokens, secure random tokens, storage digests, TOTP, and encryption of saved credentials |
| `openid-client`, `@node-saml/node-saml` | OIDC and SAML protocol handling for organization SSO |
| Axios, Multer, FormData, Google APIs, dotenv | Service/provider calls, multipart upload intake and forwarding, Google OAuth/Drive operations, and local configuration |
| Nodemon, Jest, Supertest, Oxlint | Development reload, tests and HTTP assertions, and linting |

The lockfile resolves the exact Node package versions. The manifest can allow a version range, so use `npm ci` for reproducible installation. [Backend manifest](../apps/backend/package.json) · [Backend lockfile](../apps/backend/package-lock.json)

### Text and visual AI

| Package | Why it is present |
| --- | --- |
| FastAPI, Uvicorn, Pydantic, HTTPX, python-multipart | Typed request/response contracts, ASGI serving, internal HTTP calls, and file upload parsing |
| PyMuPDF, NumPy, EasyOCR | Native PDF text, tables, page rendering, pixel arrays, and recovery of text from scanned pages |
| python-docx and openpyxl | DOCX paragraphs/runs/tables, XLSX rows/cells/visibility, and worksheet locations |
| Python `csv`, `zipfile`, `ElementTree`, `pathlib`, `re` | CSV read, PPTX ZIP/XML parsing, file handling, headings, tags, and deterministic fact checks. PPTX needs no separate presentation library |
| tiktoken | Local `cl100k_base` token approximation for chunking and evidence packing. The reranker uses its own tokenizer and pair limit |
| Sentence Transformers and PyTorch | Run the dense encoder and cross-encoder. The text image installs CPU PyTorch |
| FastEmbed, Qdrant Python client, rank-bm25 | Sparse inference, vector store access, and the separate in-memory BM25 path used for diagnostic and evaluation work |
| Ollama Python client | Local chat calls and streamed generation |
| Psycopg and SQLGlot | PostgreSQL driver with parameterized execution, and dialect-aware SQL parsing and policy checks |
| Python `sqlite3` | In-memory spreadsheet table and bounded read-only queries |
| ColPali Engine, Transformers, Torch/torchvision, Accelerate, bitsandbytes, qwen-vl-utils, Pillow, psutil | Visual token vectors, CUDA/CPU model loading and precision, image preprocessing, Qwen visual inputs, and runtime/benchmark resource measurement |

The [text requirements](../apps/ai-service/requirements.txt), [visual requirements](../apps/ai-service-visual/requirements.txt), and [visual image recipe](../apps/ai-service-visual/Dockerfile) pin or constrain versions. Text and visual services are separate environments with different dependency and device needs.

### Versions to record for reproducible runs

| Layer | Versions from the current manifests or lockfiles |
| --- | --- |
| Browser app | React `19.2.8`, React Router DOM `7.18.7`, Vite `8.4.2`, Tailwind `4.3.3` |
| Marketing website | React `19.3.1`, Vite `8.4.5`, Tailwind `4.3.5` |
| Express API | Express `4.22.3`, Prisma Client `5.22.0`, `pg` `8.23.1`, Axios `1.20.0`, Node-SAML `5.2.0`, openid-client `6.9.1`, Jest `30.5.2` |
| Text service | FastAPI `0.111.0`, Uvicorn `0.29.0`, Pydantic `2.7.1`, HTTPX `0.27.0`, Sentence Transformers `3.0.0`, FastEmbed `0.7.3`, Qdrant client `1.19.1`, rank-bm25 `0.2.2` |
| Text parsing and execution | PyMuPDF `1.24.5`, python-docx `1.1.2`, openpyxl `3.1.4`, tiktoken `0.11.0`, Ollama client `0.3.3`, psycopg `3.2.13`, SQLGlot `30.26.0`. EasyOCR and NumPy are listed without exact pins |
| Visual service | ColPali Engine `0.3.18`, Transformers `>=5.3.0,<6.0.0`, PyMuPDF `1.28.2`, Pillow `13.0.0`, Qdrant client `1.19.1`, and a PyTorch build selected for the device |

These are project versions, with separate dependency sets for production images and benchmarks. For comparisons record the actual model weights, runtime/device and installed transitive versions too. [App lockfile](../apps/frontend/package-lock.json) · [Backend lockfile](../apps/backend/package-lock.json) · [Website lockfile](../apps/website/package-lock.json)


## 6. End-to-end document processing

### Upload, worker, and publication

1. **Receive and authorize.** `POST /ai/ingest` accepts one multipart file of up to 50 MiB. The API resolves the signed-in principal, validates the destination department or folder and allowed roles, and retains the upload. A workspace can use a separate document-draft review flow before publishing.
2. **Deduplicate within scope.** The backend compares a SHA-256 digest with records in the upload's relevant scope. An unchanged indexed upload can return `200` without re-embedding. A matching pending upload can reuse its job. New indexing work normally returns `202 Accepted` with status identifiers. A content digest and a document's authorization are separate concepts.
3. **Claim a durable job.** `DocumentIngestJob` lives in PostgreSQL. The reference Compose setup defaults to two ingest workers per backend process. Work can be reclaimed when its 60-second lease expires. A 15-second heartbeat renews the lease during indexing. The worker guards updates with the lease ID and allows up to three attempts for retryable failures.
4. **Build a staged revision.** The AI service parses and indexes using a staged `index_version`. Publication checks the lease, existing index pointer, and access revision. Queries exclude pending and retired index revisions. An existing active edition can remain searchable while a replacement is being built.
5. **Publish and clean up.** The backend changes the active edition and records retirement work. Cleanup jobs remove retired vectors and artifacts. Permission changes advance the `access_version` and propagate access metadata separately. Deletion removes the live PostgreSQL authorization record and schedules cleanup of vector points and stored assets. Publication and cleanup can be retried without treating an old worker as the current owner.

[Upload controller](../apps/backend/src/controllers/ai.controller.js) · [Durable worker](../apps/backend/src/services/documentIngestQueue.js) · [Index operations](../apps/backend/src/services/documentIndexOperations.js)

### What each parser extracts

| Format | Pipeline detail |
| --- | --- |
| PDF (`.pdf`) | PyMuPDF inspects painted native text and word boxes, removes repeated margins where detected, excludes supported hidden spans, converts detected tables to Markdown, and maintains source page and normalized bounding boxes where possible |
| Word (`.docx`) | python-docx reads paragraphs and tables and filters supported hidden runs. Pagination can be a logical content boundary |
| Excel (`.xlsx`) | openpyxl reads accessible sheets/rows/cells and preserves worksheet names and ranges. Row text can be indexed for RAG. The separate Spreadsheet Query tool reads cached formula values |
| CSV (`.csv`) | Python CSV reader converts row-oriented content with column references and handles the local upload as structured text |
| PowerPoint (`.pptx`) | ZIP/XML slide traversal extracts text with slide order. This is an extraction path rather than a PowerPoint renderer |
| Plain text and Markdown (`.txt`, `.md`, `.markdown`) | Local readers preserve text and useful headings for structure-aware chunking |

The detector checks the extension and PDF or Office ZIP signature where applicable. The parser still owns full parsing and can reject malformed content. Hidden content removal is format-dependent. The pipeline treats documents as untrusted data even after removing recognizable instructions aimed at the language model. [Detector](../apps/ai-service/ingestion/detector.py) · [Parsers](../apps/ai-service/ingestion/parsers) · [Sanitization](../apps/ai-service/ingestion/sanitization.py) · [PyMuPDF page API](https://pymupdf.readthedocs.io/en/latest/classes/page/index.html)

### PDF page routing and coordinates

- **Native text.** A page with enough painted text, or a table extracted by PyMuPDF, can follow the text path. Repeated small margin text and nonpainting/hidden content can be omitted where recognized.
- **OCR.** A nonblank page with fewer than 50 usable native text characters and no extracted table is an OCR candidate. The text service renders at 200 DPI and tries the CPU English EasyOCR reader. OCR text reaching the same usability threshold is retained. Blank pages are recorded separately.
- **Visual fallback for individual pages.** Pages with unresolved OCR or an extraction failure can be sent to the optional visual service. The configured `0.30` scan ratio is a document-level classification signal based on sparse native text. The ingestion router forwards unresolved page numbers, so a single unresolved page inside a mixed PDF can take the visual path while readable pages take the text path.
- **Citation preview.** Exact quote coordinates require usable, aligned word boxes. PDF tables can use their region, and other cases can fall back to a page or chunk region. OCR and image-only pages have different evidence availability. A viewer needs both live document access and permission for the raw image or original where applicable.

[PDF parser](../apps/ai-service/ingestion/parsers/pdf_parser.py) · [Ingestion router](../apps/ai-service/main.py) · [Viewer-specific masking](Viewer_PII_Masking.md)

### Chunking and indexing algorithms

| Step | Algorithm and current limits | Why |
| --- | --- | --- |
| Structure detection | Split by headings and table runs within each page or logical unit. Rules recognize supported Markdown, numbered, uppercase, and other headings heuristically | Retains sections and table context where predictable boundaries exist |
| Default prose | Approximate BPE windows of 420 tokens with 60-token overlap using `cl100k_base`, with word and UTF-8 boundary handling. Heading/metadata can add tokens | Overlap helps carry a fact across chunk boundaries while preserving searchable units |
| Default text tables | Reuse the header and group rows toward a 420-token budget. An individual oversized row can exceed the target | Repeated headers retain field meanings |
| XLSX | Group rows by worksheet and parent context with a default limit of 12 rows or about 400 words. Child row parts use word windows, keeping sheet and cell-range provenance | Makes a cited row traceable to the workbook and preserves its local context |
| Sliding baseline | `CHUNKING_STRATEGY=sliding` uses 300 words and 45-word overlap by default | Provides a simple ablation for testing the benefits and costs of structure-aware splitting |
| Embedding and upsert | Dense encoding and sparse BM25 vectorization run on CPU. Text point writes batch up to 128. Qdrant stores payloads alongside vectors for file, page, sheet, cell, scope, and version filters | Joins evidence metadata to every result and avoids loading the full corpus into the generator |

### Qdrant collections and payload indexes

| Collection | What it stores |
| --- | --- |
| `ekip_documents_hybrid` | One point per searchable text chunk, with named `dense` cosine vector and `sparse` IDF-assisted BM25 vector |
| `ekip_visual_documents_maxsim` | One point per indexed visual page with a matrix of 128-dimensional ColPali vectors and page provenance |
| `ekip_visual_documents` | Legacy visual collection supported by search and cleanup while older indexes exist |

The text collection creates keyword indexes for `org_id`, `workspace_id`, `department_id`, `allowed_role_ids`, `document_id`, `doc_family_id`, and `index_version`, integer indexes for `version_num` and `chunk_index`, and a boolean index for `is_latest`. Other fields in the point payload include `index_pending`, file name and type, page or worksheet, cell range, excerpt, and coordinates when available. Reading and writing use separate reusable Qdrant clients with default timeouts of 5 and 60 seconds respectively. Selected transient operations have two configured retries by default.

Parent identifiers and parent text are stored on chunks. The normal Ask prompt assembles children and selected neighbors. `PARENT_CONTEXT_ENABLED` appears in the configuration templates as an unwired expansion setting. Enabling contextual ingestion produces a small context line and records the cost. Ordinary chunks already have a structured `retrieval_text` string, which takes precedence over the `context + text` fallback when embedding or reranking. These details matter when comparing the benchmark and production paths.

[Structure rules](../apps/ai-service/chunking/structure.py) · [Tokenizer and windows](../apps/ai-service/chunking/tokens.py) · [Chunk assembly](../apps/ai-service/chunking/service.py) · [Embedding payload](../apps/ai-service/embeddings/service.py) · [Qdrant client and collections](../apps/ai-service/embeddings/qdrant_client.py) · [Optional contextualization](../apps/ai-service/contextualization.py)

## 7. Ask, retrieval, and citations

### What happens in one request

1. **Identify the user and source mode.** The backend authenticates the account and enforces permissions and per-user limits. The browser can choose Documents, an authorized database, or Auto. Projects, source selectors, and Team Assistants can narrow access further. The backend derives tenant and role from the authenticated principal.
2. **Resolve fast paths.** Supported greetings and check-ins return small local replies without Qdrant. Questions such as “What documents can I access?” use the live PostgreSQL filter and list up to 100 authorized indexed filenames. A chat recap summarizes eligible turns after checking their source revisions. A recap can use the local model without performing a new corpus search.
3. **Snapshot scope and choose editions.** The AI service calls the backend for authorized document IDs, access revisions, published dates, and index exclusions. It can recognize version phrases, choose the latest authorized member of a document family, apply supersession, or restrict to retained editions published by a UTC cutoff using `as of YYYY-MM-DD`. The newest visible edition is determined within the caller's scope.
4. **Create query vectors and retrieve.** Dense and sparse encoding can run concurrently. Qdrant receives matching access and revision constraints on each prefetch and the fused result. The standard path uses up to 40 candidates per branch. A query with no sparse terms can use the dense prefetch alone. Version comparisons interleave candidates from requested editions before ranking.
5. **Reauthorize and rerank.** The AI service checks candidate document revisions with PostgreSQL before sending passages to the cross-encoder. It ranks up to 30 passages, preserving chunk provenance. If the strongest score is below the default `-2.5` rewrite threshold, ordinary Ask can try one rewrite while keeping the scope and original question for generation. Passages below `-6` are excluded by default. When permitted, a version-specific search can relax its version filter and label the fallback. Explicit historical searches and claim verification avoid that ordinary relaxation.
6. **Pack evidence.** Standard Ask chooses up to five passages. It applies an approximate 2,760-token passage budget adjusted for headers, instructions, and question cost. The first two selections can bring in same-document, same-version neighbor excerpts, with a maximum of 150 tokens per neighbor under the remaining budget. A fresh source authorization result is intersected with the packed context before generation. Verified documents can receive preference when scores are close enough and verification is current.
7. **Generate.** The default Ollama options use temperature `0.0`, a 4,096-token context, and up to 512 output tokens. The prompt isolates evidence from instructions and asks for text supported by retrieved excerpts, with source tags or `NOT_FOUND`. Thinking can be enabled through the relevant model setting or supported deep comparison. The text pipeline can fall back to the visual service when text evidence is insufficient and the request is eligible.
8. **Resolve and check citations.** The extractor understands `[S1]` and compatible `[SOURCE 1]` tags, including supported multi-source forms. Provenance includes document ID, page, chunk, excerpt, sheet or cell range, and coordinates when available. The API enriches edition metadata from PostgreSQL. If valid tags are missing, the fallback chooses candidate evidence with at least 30% term overlap for a sentence. Literal checks flag unsupported numeric values, currencies, percentages, and common dates against the cited packed text. Warnings are saved with the answer and can appear when history is reopened.
9. **Release and store.** Browser streaming uses SSE. Progress can arrive while work runs. The backend rechecks authorized context before forwarding evidence-bearing tokens and again before the final response. The final `citations` event includes history ID, answer, sources, and warnings. Clients requesting JSON receive the completed response directly. Viewers with personal-data masking wait for safe whole-response masking.
10. **Reuse only eligible results.** The process-local cache holds up to 256 completed answers for five minutes. It binds reuse to the normalized question, principal, scope and model state, with a fresh authorization check. An eligible same-key hit uses exact query equality or a similarity of at least 0.98. Narrow search/assistant contexts, claim verification, redacted requests, personal instructions, custom providers, and other nonstandard paths limit caching. Answers with citation warnings are excluded.

[Ask planner and context packer](../apps/ai-service/retrieval/ask.py) · [Text orchestration and cache](../apps/ai-service/main.py) · [Generation](../apps/ai-service/generation/generator.py) · [Citation extractor](../apps/ai-service/citations/extractor.py) · [Fact checks](../apps/ai-service/citations/facts.py) · [Backend release path](../apps/backend/src/controllers/ai.controller.js)

### Search algorithms in plain language and math

| Algorithm | How to explain it | EKIP implementation |
| --- | --- | --- |
| Semantic dense retrieval | Cosine similarity compares the direction of a query vector with a passage vector. Nearby vectors can match paraphrases even when exact words differ | Named `dense` Qdrant vector. Default CPU BGE encoder is 384-dimensional |
| Lexical BM25 | Term frequency saturates, long passages are normalized, and uncommon matching terms receive more weight. Useful for precise vocabulary and identifiers | FastEmbed sparse vectors and Qdrant IDF in live Ask. `rank-bm25` supplies a separate access-filtered in-memory diagnostic/baseline path |
| Reciprocal Rank Fusion | Combine positions across different similarity scales. A result high in both rankings earns two contributions | Live Ask uses the Qdrant server's RRF defaults. The Python diagnostic fusion implements `sum(weight / (60 + one_based_rank))` with configurable branch weights |
| Cross-encoder ranking | The model reads query and passage together and returns a relevance score. Pair scoring costs more than comparing previously stored vectors, so it runs on a shortlist | CPU MiniLM by default, 16-pair batches, 512-token combined budget including separators. The passage text is preserved ahead of extra metadata when trimming |
| Visual MaxSim | For each query token vector, choose the most similar page token vector, then sum those best matches. Keeping multiple vectors preserves local page information | Qdrant multivector cosine `MAX_SIM`. EKIP divides the result by query-token count for thresholding and retains a legacy single-vector compatibility path |
| Calendar and edition rules | Parse version/date intent, group related versions, expire superseded editions where applicable, and check live access | Python rules and PostgreSQL publication metadata. There is no change in user permissions when searching historical content |

If a chunk is ranked first and fourth by two equally weighted branches, the **Python** fixture formula gives it `1/61 + 1/64`. A top hit whose sources disagree still needs verification and can yield a conflict response. Recall at the shortlist stage and final citation support are different measurements. [Original RRF paper](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf) · [Qdrant hybrid search](https://qdrant.tech/documentation/search/hybrid-queries/) · [Qdrant multivectors](https://qdrant.tech/documentation/tutorials-search-engineering/using-multivector-representations/) · [Live Qdrant search](../apps/ai-service/retrieval/service.py) · [Python RRF](../apps/ai-service/retrieval/hybrid_search.py)

**How Qdrant finds candidates.** Cosine similarity is the dot product divided by the product of both vector lengths. Qdrant can use a filter-aware Hierarchical Navigable Small World (HNSW) graph for dense approximate nearest-neighbor search and can score matching points directly when its planner decides that a smaller scan is cheaper. The sparse branch uses a different index. EKIP supplies the filters to the server. Its Python code owns the application shortlist and later permission rechecks. [Qdrant indexing](https://qdrant.tech/documentation/manage-data/indexing/) · [Collection creation and payload indexes](../apps/ai-service/embeddings/qdrant_client.py)

### Grounding, citation warnings, and absence of evidence

- **`NOT_FOUND`** is the normal document abstention when evidence is insufficient. It can reflect missing documents, a retrieval miss, insufficient evidence, a restricted scope, or model behavior. The response preserves the privacy of restricted sources.
- **Claim verification** classifies a submitted statement as supported, contradicted, or not found. The model proposes evidence quotes and the code checks them against supplied passages. If both accessible sides disagree, the UI can show conflicting evidence.
- **Numeric checks** catch changes such as `$12,000` becoming `$120,000` or a date flipping day and month. The check covers literal occurrences with some format normalization. Review the citation to confirm the correct policy, arithmetic, and the wider meaning of the claim.
- **Bounded quoting** checks generated text for long runs copied from retrieved excerpts. The reference constant is 45 consecutive verbatim words. The goal is to support concise cited answers while limiting bulk reproduction.
- **Citation geometry** is an aid to evidence review. Source tags or fallback links identify evidence candidates. Text-level coordinates depend on aligned parser output, and image citations identify pages used by the visual model.

[Claim and conflict generation](../apps/ai-service/generation/generator.py) · [Quotation limiter](../apps/ai-service/generation/quotation_limit.py) · [Answer UI](../apps/frontend/src/components/citations/AnswerResult.jsx)

## 8. Orchestration and online search

### Four kinds of orchestration in EKIP

| Kind | Mechanism | What to say in a review |
| --- | --- | --- |
| Request orchestration | Direct Express and FastAPI handlers, explicit branches, `asyncio.gather`, thread offload for blocking work, and SSE | The application chooses the allowed route, checks evidence at defined boundaries, and records the result |
| Inference scheduling | The FastAPI Ollama gateway maintains interactive and background queues with one active generation. It gives a waiting background job a turn after four interactive selections, defaults to 32 waiters, and propagates cancellation | Small deployments avoid concurrent model contention. Queue wait is part of latency, and queue depth is a resource setting |
| Durable workflow orchestration | PostgreSQL leases, retries, revision checks, publication and independent cleanup, source synchronization, and trace retention | The worker can recover after a process restart. A durable lease is different from an in-memory inference queue |
| Deployment orchestration | Docker Compose services, profiles, health checks, a migration job, networking, and named volumes | Compose manages the reference single-host stack and startup ordering. Application code manages per-user workflow and access |

EKIP uses custom orchestration so the owner of each permission check, retry, model call, and stream boundary can be inspected directly. A framework such as LangChain, LangGraph, LlamaIndex, Haystack, or CrewAI could supply reusable components and become useful for a different design. Current application flows are implemented in the project's Node and Python code. Haystack appears in a historical comparison benchmark. Kubernetes would address infrastructure scheduling and multi-host operations, which is a different concern from application request orchestration. [AI entrypoint](../apps/ai-service/main.py) · [Ollama gateway](../apps/ai-service/inference_queue.py) · [Backend workers](../apps/backend/src/index.js) · [Compose](../docker-compose.yml) · [Haystack benchmark](../baseline/HEAD_TO_HEAD.md)

### Routing, Research, and conversation

- **Auto.** The API checks which routes the caller can use. The normal classifier selects `documents` or `sql`, using up to three relevant recent turns if supplied. The frontend can handle a `both` result by running two bounded requests and showing their outcomes separately. Selecting a route changes the retrieval path, never the authorization rules.
- **Research.** A planning prompt decomposes an eligible question into proposed subqueries, with a simple split fallback when parsing fails. The live loop executes the original question and at most two extra searches, balances their contribution, and caps the packed evidence at five passages and 1,700 tokens. It reports incomplete coverage. Research searches the workspace corpus.
- **Follow-ups.** The corpus Ask path wires a bounded low-score rewrite and a separate chat recap flow. The repository's `rewrite_followup_query` helper is currently unused by standard document Ask. SQL intent and Auto routing can receive recent-turn context under their own contracts.
- **Team Assistants.** The admin configures instructions and a document allowlist. A request intersects assistant documents, selected source scope, and the viewer's live access. A missing or unauthorized assistant fails explicitly. The same architecture can support scoped assistants without arbitrary action execution.

[Route classifier and research planning](../apps/ai-service/generation/generator.py) · [Browser route handling](../apps/frontend/src/pages/Ask.jsx) · [Assistant resolution](../apps/backend/src/controllers/teamAssistants.controller.js) · [Chat recap](../apps/backend/src/services/conversationRecap.js)

### Why Ask does not search the open web

**Current behavior.** In this checkout the regular Ask backend rejects `webSearchEnabled: true` with `403 WEB_SEARCH_UNAVAILABLE`. The browser bootstrap advertises workspace sources. The AI entrypoint rejects web context for document Ask. The repository contains configuration and unwired Ask adapters for Tavily, Brave, Exa, SearXNG, and native tools from OpenAI, Gemini, and Anthropic. [Ask settings](../apps/backend/src/services/askSettings.js) · [Browser bootstrap](../apps/backend/src/routes/me.routes.js) · [Web adapter code](../apps/backend/src/services/webSearch.js)

The public documentation search matches text already loaded on the docs page in the visitor's browser. The signed-in workspace searches authorized evidence through Ask. [Public site demo and documentation](#public-site-demo-and-documentation)

| Path | Where evidence comes from | What can leave the deployment |
| --- | --- | --- |
| Local Ask or Research | Authorized indexed excerpts and optionally authorized page images | Default local inference stays inside the deployment. First-time asset downloads and optional connected services have separate network paths |
| Connected PostgreSQL | Approved schemas and rows within the selected read-only policy | Database connection traffic to that selected source |
| Scheduled connectors | A preconfigured source and scope, with copies published through EKIP ingestion | Provider API calls for approved source content and permissions |
| External generation | Authorized internal evidence for an approved model and policy | Question and allowed context can be sent to the selected provider. Egress is subject to the configured policy |
| Public search adapters | Public pages or hosted search responses | A separate public search integration would send sanitized queries and receive public results. Current Ask keeps this path disabled |

The product question is usually about **the organization's policy, permissions, and evidence**. The workspace holds the private edition, the caller's grants, and provenance for internal claims. Live public lookup introduces additional egress, latency, and untrusted content. The active Ask contract uses workspace evidence and explicitly connected data. Upstream web search features are useful for public research in integrations designed for that trust boundary. [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [SearXNG search API](https://docs.searxng.org/dev/search_api.html) · [Offline operation](13_Air_Gapped_Deployment.md)

## 9. Structured data, comparison, and visual retrieval

### External PostgreSQL Ask

1. An administrator configures an approved database source and a restricted read-only connection. Schema discovery produces eligible tables and columns for the model. TLS and allowed host settings come from the deployment policy.
2. The SQL intent handler can distinguish schema/meta questions and conversational follow-ups from requests that actually need SQL. For generated SQL, EKIP prompts `SQL_MODEL` with an allowed schema and applicable examples.
3. SQLGlot parses one PostgreSQL `SELECT` into an abstract syntax tree. EKIP checks the statement shape, binds authorized objects and columns, applies tenant or explicit row policy filters, and sets a limit. The default execution row ceiling is `SQL_MAX_ROWS=1000`. The API returns at most 100 rows.
4. Psycopg uses a fresh read-only transaction, native bound parameters, and a default five-second statement timeout. Eligible validation or execution errors can receive bounded correction attempts. A model can report that the available schema cannot answer the question.
5. The UI can show SQL, columns, sortable rows, warnings/truncation, charts where data fits, and CSV export. Chart selection uses category/number compatibility, valid dates for lines, and bounded category counts. Negative values or unclear shapes fall back to the table where appropriate.

SQL authorization combines application policy with a least-privilege database account and read-only execution. It is distinct from the internal PostgreSQL database that stores EKIP's own records. [SQL generator and retry](../apps/ai-service/generation/sql_query.py) · [AST validation](../apps/ai-service/generation/sql_validation.py) · [Tenant and row policy](../apps/ai-service/generation/tenant_sql.py) · [PostgreSQL execution](../apps/ai-service/data_sources/postgres.py) · [PostgreSQL transaction modes](https://www.postgresql.org/docs/16/sql-set-transaction.html) · [Chart selection](../apps/frontend/src/components/results/chartData.js)

### Spreadsheet Query and Extract Table

| Tool | Input | How it answers |
| --- | --- | --- |
| Document Ask | CSV/XLSX already in the text index | Retrieves relevant row passages and cites the available cell range or sheet |
| Spreadsheet Query | One retained CSV or XLSX worksheet the caller can access, with **View personal data** permission | Loads an in-memory SQLite table `records` and executes restricted read-only SQL over actual rows. Limits are 10 MiB input, 24 MiB expanded XLSX, 20,000 rows, 128 columns, 250,000 cells, 4,000 SQL characters, and 100 result rows. `_row` provides row provenance |
| Extract Table | Several authorized documents and named fields | Searches relevant passages per field and asks the model to extract bounded evidence into a result table |
| Compare | Two authorized editions | Retrieves material from each side, then constructs common points, differences, conflicting claims, or review pairs with source quotes. Structured spreadsheet rows can take a deterministic comparison path |

Spreadsheet Query preserves leading-zero IDs as text, can type suitable CSV columns as numeric, and uses saved formula values for XLSX. Excel recalculation is outside the SQL engine. The SQLite authorizer and execution work budget constrain this path separately from the PostgreSQL connector. [Spreadsheet Query guide](Spreadsheet_Query.md) · [SQLite spreadsheet implementation](../apps/ai-service/generation/spreadsheet_query.py) · [SQLite authorizer](https://www.sqlite.org/c3ref/set_authorizer.html) · [Structured comparison](../apps/ai-service/generation/structured_comparison.py)

### Visual search and Q&A

1. Render selected PDF pages as images, typically at 150 DPI, and retain them in shared uploads. Record document ID, edition/page, and scope along with image metadata.
2. Encode each page through ColPali. Write multi-vectors in groups of eight pages to `ekip_visual_documents_maxsim`. Legacy collections remain relevant for lookup and cleanup.
3. Encode the question with the paired ColPali query encoder and search using MaxSim under the caller's authorized scope. Apply the visual similarity floor, `VISUAL_MIN_SCORE=0.5` by default in Compose. The visual request defaults to up to four pages, with wider candidate selection where version routing needs it.
4. Release local Ollama residency when applicable, then run Qwen2-VL over permitted page images. The visual service loads the selected model on demand and returns the active model ID with a generated answer. The locks serialize visual model work. The selected profile governs whether Qwen stays loaded after the request.
5. Return page-based evidence. Text Ask invokes the visual path as a fallback in eligible requests with insufficient text evidence. If text passages and visual findings are both available, a text synthesis step can combine them.

[Visual service](../apps/ai-service-visual/main.py) · [ColPali indexing and search](../apps/ai-service-visual/visual/colpali_embedder.py) · [Qwen2-VL inference](../apps/ai-service-visual/visual/qwen_generator.py) · [Visual benchmarks](../apps/ai-service-visual/benchmarks/README.md)

### Visual model profiles and GPU memory

With `VISUAL_PROFILE=auto`, the visual service checks the resolved device and total memory on CUDA device 0. It converts device memory to GiB before applying the thresholds. These thresholds select a configuration. Measure available memory and latency on the actual host with both retrieval and generation enabled.

| Profile | Automatic selection | Qwen checkpoint | Precision and residency |
| --- | --- | --- | --- |
| `low` | CPU or CUDA below 12 GiB | `Qwen/Qwen2-VL-2B-Instruct` | CPU uses FP32. CUDA tries bitsandbytes 4-bit NF4 and falls back to its normal floating-point dtype if loading in 4-bit fails. Releases Qwen after the answer |
| `medium` | CUDA from 12 GiB up to 24 GiB | `Qwen/Qwen2-VL-2B-Instruct` | CUDA uses BF16 where supported or FP16. Keeps Qwen resident to avoid loading the model on each request |
| `high` | CUDA at 24 GiB or higher | `Qwen/Qwen2-VL-7B-Instruct` | Uses the same CUDA dtype selection and keeps the larger checkpoint resident |

`VISUAL_DEVICE` accepts `auto`, `cuda`, or `cpu`. An explicit `cuda` setting requires an available CUDA device. Set `VISUAL_PROFILE` to `low`, `medium`, or `high` to choose a preset directly. `QWEN_MODEL` overrides the checkpoint. `VISUAL_QUANTIZE_4BIT` and `VISUAL_KEEP_LOADED` override the profile's quantization and residency. Quantization applies to the CUDA model-loading branch. ColPali search and its stored vectors use separate configuration. [Visual runtime selection](../apps/ai-service-visual/visual/runtime.py) · [Visual environment template](../apps/ai-service-visual/.env.example)

For a native run, set the overrides in the visual service environment. In base Compose, `VISUAL_DEVICE` is passed through to the container and `VISUAL_PROFILE` uses the code's automatic default. To pin a profile or model in Compose, pass the corresponding variables to `ai-service-visual` in an override. For offline use, preload the checkpoint selected on the target host. Staging on a GPU with a different memory tier can cache a different checkpoint. [Compose visual service](../docker-compose.yml) · [Offline bundle script](../ops/offline_bundle.py) · [Air-gapped deployment](13_Air_Gapped_Deployment.md)


## 10. Permissions, authentication, and privacy

### Four separate layers of access

1. **Identity and session.** Authentication verifies the access token, then loads an active user and the current session revision. The backend resolves live object access from current database policy.
2. **Tenant, role, and object policy.** A workspace belongs to an organization, departments belong to a workspace, and roles can be organization-wide or department-scoped. A user's current role, department scope, additional authorized departments, effective folder or document grants, and approved access requests determine eligible documents. Approved access requests grant read access only; deletion, re-indexing, and other mutations still require their own authorization. A protected Owner has elevated workspace authority, with tenant boundaries and managed source ACL checks still applicable.
3. **Retrieval authorization.** Live Ask obtains an allowed document-ID set and index exclusions from PostgreSQL. Qdrant applies that scope to the branches before ranking. The AI service checks revisions again after retrieval and before admitting packed evidence. The Permission Simulator checks eligibility within the caller's authorized scope without generating an answer.
4. **Release authorization.** Recheck before evidence exposes text or a preview. The backend verifies context documents and access revisions at release. History, branching, shared chats, previews, copy, and trace access have their own current-scope checks. If access changes while a request runs, remaining release can fail with `409`. Text already delivered cannot be recalled.

Ranked role positions govern who can administer subordinate roles and users. The operation validates the actor's authority and scope and uses a transaction to serialize relevant changes. Ordinary search still requires tenant scope and current document access. [Role hierarchy](../apps/backend/src/services/roleHierarchy.js) · [Document authorization](../apps/backend/src/services/documentAuthorization.js) · [Index access filter](../apps/ai-service/retrieval/rbac_filter.py) · [Share authorization](../apps/backend/src/controllers/conversations.controller.js)

Ask also supports permission-aware workspace questions. `What documents can I
access?` lists only the caller's readable, indexed documents (up to 100).
Role-list questions use the same permission and department scope as role
administration; document search or upload permission alone does not expose
role or user administration. Built-in help for Ask controls is answered
without searching workspace files. Obvious English typos may be corrected
when the system is confident; the interpreted wording is shown with the answer.

Ask also supports permission-aware workspace questions. `What documents can I
access?` lists only the caller's readable, indexed documents (up to 100).
Role-list questions use the same permission and department scope as role
administration; document search or upload permission alone does not expose
role or user administration. Built-in help for Ask controls is answered
without searching workspace files. Obvious English typos may be corrected
when the system is confident; the interpreted wording is shown with the answer.

### Authentication and service boundaries

| Control | Current implementation and practical detail |
| --- | --- |
| Password authentication | bcryptjs hashes passwords. Policy checks a minimum of eight characters, uppercase/lowercase/digit, a common-password list, and a 72-byte UTF-8 limit aligned with bcrypt. Persisted account lockout uses five failures and a 15-minute lock. IP/account throttling adds a separate limit |
| Sessions | `HS256` access JWTs expire after 15 minutes. Seven-day refresh tokens are randomly generated, stored as digests, and rotate on use. The browser keeps the access token in module memory and persists its refresh token locally to restore the session. Session revisions support invalidation when a user is disabled or credentials change |
| TOTP MFA | RFC 6238-style six-digit time-based authenticator codes with 30-second steps. Enrollment uses an authenticator QR. Verification uses a short clock window and the secret is encrypted at rest. Authenticator code generation can work offline. [TOTP standard](https://www.rfc-editor.org/rfc/rfc6238) |
| SSO and SCIM | Configured per organization and IdP connection. OIDC uses the registered issuer, state, nonce and PKCE. The SAML flow checks signed responses/assertions as configured and binds them to the request. SCIM can provision and deactivate users with a bounded operation set. IdP group claims map to eligible roles and exclude Owner. [SSO and SCIM guide](SSO_and_SCIM.md) |
| Public keys | `/v1/ask` is a scoped JSON document API. The issuing account's live role/workspace and key expiry/revocation matter, and keys are stored as digests. The session API creates, lists, and revokes keys. [Public Ask API](Public_Ask_API.md) |
| Internal service calls | The shared `x-ekip-service-key` authorizes protected backend-to-AI and visual endpoints. User-context operations additionally carry scoped identity or user authorization. Keep internal ports private |
| Secrets and network | `TOKEN_ENCRYPTION_KEY` protects saved credentials with AES-256-GCM. Preserve it with encrypted backups. Use HTTPS for shared deployments, exact trusted proxy configuration, deployment origin allowlists, and least-privilege source accounts |

[Auth controller](../apps/backend/src/controllers/auth.controller.js) · [JWT utility](../apps/backend/src/utils/jwt.js) · [Refresh tokens](../apps/backend/src/utils/refreshToken.js) · [TOTP utility](../apps/backend/src/utils/totp.js) · [Credential storage](../apps/backend/src/utils/integrationSecurity.js) · [Rate limiter](../apps/backend/src/middleware/rateLimiter.js)

Express defaults include 30 Ask requests, 4 requests matching the bulk-extraction heuristic, and 50 uploads per minute per user. Each limiter can be set through its corresponding `RATE_LIMIT_*` variable. Login has separate IP and account/IP throttles. In a multi-replica deployment, plan shared gateway limits because the default Express counters are process-local. [Limiter defaults](../apps/backend/src/middleware/rateLimiter.js) · [Gateway and production setup](10_Deployment_Handbook.md#production-deployment-checks)

### Privacy, audit, and governance

- **Personal data masking.** A viewer without `documents:view_pii` can receive masked answer text, excerpts, and diagnostics. Common identifiers and configured exact terms are covered. Raw PDFs and page images cannot be safely masked with the same text patterns, so restricted viewers receive safer text previews when available. The detector is heuristic and needs a separate privacy review for regulated workloads. [Viewer masking](Viewer_PII_Masking.md)
- **Prompt and output handling.** Evidence is treated as untrusted data, supported hidden content and recognizable model-directed spans are removed, and prompts require grounding. There is no general-purpose action executor in Ask. SQL and connector operations have explicit validation and authorization layers.
- **Auditing.** The application records relevant access, authentication, administration, and answer events. PostgreSQL migrations enforce append-only behavior for the audit table. CSV exports guard against spreadsheet formulas. Operational metrics use aggregate labels rather than exposing request text, credentials, or document identifiers through those endpoints.
- **Monitoring and feedback.** Analytics reports seven-day question activity, unanswered rates, average latency, and repeated questions. Knowledge Gaps groups unanswered questions by normalized wording. Knowledge Health surfaces stale editions, duplicate groups, and recorded conflicts. Users can opt in to evaluation feedback, and an authorized reviewer can export sanitized regression candidates.
- **Current document verification.** Authorized reviewers record a review date and applicable edition for documents or answers. Replacement, expiry, or changed access can invalidate the ability to rely on a previous verification. Automated citation checks and human verification serve different purposes.

[Audit utility](../apps/backend/src/utils/audit.js) · [Knowledge and verification routes](../apps/backend/src/routes/knowledge.routes.js) · [Knowledge Gaps](../apps/backend/src/controllers/admin.controller.js) · [Evaluation feedback](../apps/backend/src/controllers/evaluationFeedback.controller.js)

## 11. Connectors and synchronization

| Source | Scheduled scope and content | Access model |
| --- | --- | --- |
| Mounted local folder | Workspace-specific root or relative folder. Mount a share into that path for network files. Hidden entries and symlinks are skipped | EKIP destination department and grants |
| GitHub | Public repository tree with optional branch/tag. Stable blob revisions track changes | Public source read and EKIP grants on copies |
| Google Drive | OAuth for manual import or a scheduled folder. Scheduled sync walks the tree and tracks file IDs and revisions | Manual copies use selected EKIP grants. Scheduled copies require fresh matching direct Google user permission plus EKIP grants |
| Jira Cloud | Project issues and relevant fields such as summary, status, type, and description | Source read credential and EKIP audience for copies |
| Confluence Cloud | Current pages in a selected space | Source read credential and EKIP audience for copies |
| Notion | A shared root page plus supported nested text blocks and tables | Read integration token and EKIP audience for copies |
| Slack | A bounded recent-message window in one channel. Scheduled ingestion is separate from an interactive bot | Scoped bot token and EKIP audience for copies |
| SharePoint Online | Supported files in one library or selected folder | Scoped app credentials and EKIP audience for copies |
| Dropbox | Supported file tree below a selected folder | Read-only app credentials and EKIP audience for copies |

Source owners are rechecked for active publishing and removal authority. A complete scan can reconcile up to 1,000 records. Changed documents go through normal ingest. IDs or revisions support incremental source detection, while changed files normally re-parse and re-embed as a unit. A complete snapshot can retire removed files. On incomplete scans, previous copies can remain. For scheduled Drive, unseen, stale, or unsupported identity grants are handled by the live mirror rules. Other copied sources use the published EKIP ACLs, so publish only to the intended audience.

The remote provider adapters define file and data limits, which include 50 MiB for supported file downloads and bounded record/snapshot sizes. For sources with a schedule interval, the reference range is 60–3,600 seconds with a 300-second default. You can monitor configured sources, pause/resume, replace eligible credentials, and verify indexing under Documents. [Detailed connector guide](Source_Connectors.md) · [Connector sync worker](../apps/backend/src/services/connectorSync.js) · [Google Drive permission mirror](../apps/backend/src/services/drivePermissions.js)

## 12. Install, operate, and troubleshoot

### Clean local setup

1. Install Git and Docker with Compose v2. On Windows, use the Linux/WSL 2 engine. The first connected setup needs storage and internet access for packages, images, tokenizer and model files.
2. Clone the project. Copy the root `.env.example` to `.env` or run the secret generator in the quickstart. Generate private `JWT_SECRET`, `AI_SERVICE_API_KEY`, `POSTGRES_PASSWORD`, and `TOKEN_ENCRYPTION_KEY`. For a local workstation, set `EKIP_PUBLIC_BIND_ADDRESS=127.0.0.1` before starting.
3. From the repository root, run the text stack and pull the needed models. The SQL pull is only needed for the default PostgreSQL query model.

```sh
git clone https://github.com/Jnanamithran/ekip-platform.git
cd ekip-platform
# Configure the root .env before starting Compose.
docker compose --profile ai up --build -d frontend ai-service
docker compose --profile ai ps --all
docker compose --profile ai exec ollama ollama pull qwen3.5:4b
docker compose --profile ai exec ollama ollama pull llama3.2:3b
docker compose --profile ai exec ollama ollama pull qwen2.5-coder:7b
```

4. Open [the local app](http://localhost:5173). Sign up for a workspace, upload a non-sensitive TXT or CSV sample, wait for **Indexed**, ask a question, and open its citation.
5. For scanned-page visual retrieval, select `ai-service-visual` explicitly on a host with matching NVIDIA Docker GPU support. Start the targeted text services when testing a CPU laptop to avoid starting GPU services just by enabling a whole profile.
6. For native Windows development, run PostgreSQL, Qdrant, and Ollama locally and start Python, Express, and Vite in separate terminals. Run the Prisma generation and migrations for the backend schema in the normal order. [Quickstart](../README.md#quickstart) · [Native Windows guide](../LOCAL_RUNNING.md) · [Deployment handbook](10_Deployment_Handbook.md)

The CPU override disables visual retrieval on the text service. Enable the `ai` profile and target the text services explicitly. From the project root, a plain `up` with the CPU override and default profile selection starts only the unprofiled services. The GPU example adds the visual service explicitly and uses the base configuration. [CPU override](../docker-compose.cpu.yml) · [Docker Compose profiles](https://docs.docker.com/compose/how-tos/profiles/#auto-starting-profiles-and-dependency-resolution)

```sh
# CPU-only text stack
docker compose -f docker-compose.yml -f docker-compose.cpu.yml --profile ai up --build -d frontend ai-service
docker compose -f docker-compose.yml -f docker-compose.cpu.yml --profile ai exec ollama ollama list

# GPU stack with visual retrieval on a supported host
docker compose --profile ai up --build -d frontend ai-service ai-service-visual
```

### Configuration and persistence checklist

| Item | Where it matters |
| --- | --- |
| `POSTGRES_PASSWORD` and `DATABASE_URL` | Access to the app database. Retaining an existing volume requires matching its configured role password |
| `JWT_SECRET`, `AI_SERVICE_API_KEY`, `TOKEN_ENCRYPTION_KEY` | Session integrity, internal service authentication, and decrypting saved credentials. Handle and back them up separately. Never place them in issue reports |
| `VITE_API_URL` | Browser-facing backend URL baked into the app build. Container-to-container URLs use Compose service names instead |
| `FRONTEND_ORIGINS`, `FRONTEND_URL`, `TRUST_PROXY` | Gateway, browser origins, callbacks, and forwarded-IP handling. Configure HTTPS for a shared instance |
| `LLM_MODEL`, `LLM_FALLBACK_MODEL`, `LLM_KEEP_ALIVE`, `LLM_THINKING`, `SQL_MODEL` | Local model selection and request behavior. Default keep-alive is 30 minutes. Model assets need to exist on the appropriate server |
| `EMBEDDING_MODEL`, `EMBEDDING_VECTOR_SIZE`, `EMBEDDING_QUERY_PREFIX`, `EMBEDDING_PASSAGE_PREFIX` | Dense index recipe. Capture settings with an index and its benchmark. Changing indexed embeddings normally requires a fresh index |
| `RERANKER_MODEL`, `RERANKER_REWRITE_SCORE`, `RERANKER_MIN_SCORE` | Cross-encoder selection and score policy. Set both calibrated thresholds for a custom model |
| `VISUAL_DEVICE`, `VISUAL_MIN_SCORE`, `PDF_SCANNED_PAGE_RATIO_THRESHOLD` | Optional image pipeline device, relevance floor, and scanned-document classification |
| `VISUAL_PROFILE`, `VISUAL_QUANTIZE_4BIT`, `VISUAL_KEEP_LOADED`, `QWEN_MODEL` | Visual Qwen checkpoint, precision, and residency. Capture these settings alongside device and model revision when reporting visual benchmarks |
| `DOCUMENT_INGEST_WORKERS`, `OLLAMA_QUEUE_DEPTH` | Ingest concurrency and waiting inference capacity |
| `EKIP_LOCAL_MODEL_ORIGINS`, `EKIP_EXTERNAL_MODEL_ORIGINS`, `SQL_SOURCE_ALLOWED_HOSTS`, `SQL_SOURCE_REQUIRE_TLS` | Explicit permitted network destinations and database transport policy. The operator remains responsible for service networks |
| `EKIP_OFFLINE` and offline Compose assets | Disable or isolate supported online paths using the bundled profile and preloaded weights and resources |

The named volumes preserve PostgreSQL, Qdrant, Ollama weights, retained documents/pages, and Hugging Face assets across an ordinary `docker compose --profile ai down`. A volume-removing shutdown deletes persisted data. Keep database backups, retained uploads, Qdrant snapshots, and secrets together under a compatible recoverability plan. The backup tool captures consistent service artifacts and validates an empty restore target. Verify documents and permissions in an isolated restore before adopting it as the recovery procedure. [Environment template](../.env.example) · [Compose volumes](../docker-compose.yml) · [Backups and restore](12_Backup_and_Restore.md)

### Health, monitoring, and triage

| Symptom or signal | Check |
| --- | --- |
| App cannot reach the API | Confirm frontend API origin, backend `/health`, correct Compose ports, migration status, and allowed browser origin |
| Upload is stuck | Inspect the document's status, queue and worker logs, retained upload storage, model availability, and version/lease conflicts |
| Indexing failed on PDF | Check per-page text, OCR, or visual route, supported format, visible text, OCR resources, and optional visual availability |
| Model unavailable | Inspect `ollama list` and configured tags. Confirm the text service reaches the inference gateway, and distinguish queue-full `429` from upstream model failures |
| Live Ollama pull cannot connect | Check the backend's direct Ollama connection and the running Ollama service. Use the Compose CLI with the base configuration and verify the installed tag in the same Ollama instance that serves inference |
| No citation or suspicious answer | Verify role and scope, file status, edition, and related passages. Open the cited source and compare each warning sentence with its excerpt |
| SQL failure | Check the selected authorized source, granted schema, read-only credentials, host/TLS setup, SQL model, and timeout |
| Drive sync stale | Check owner account, connector permissions, source status and last complete scan, and reader identity/linking where scheduled ACL mirror applies |
| Search latency rises | Separate request time, queue wait, text pipeline time, score drift, no-answer share, and pending ingestion. Scrape each replica independently |
| No data on metrics | Use the service key header on backend and text AI `/metrics`. Check backend queue metrics availability, target routing, and scrape configuration |
| A role changed mid-request | Retry with the new live scope. An authorization revision mismatch intentionally stops release |

Backend `/ops/metrics` is the existing protected JSON snapshot. Prometheus `/metrics` on the backend exposes request-duration histograms by operation/status and ingestion/index backlog. The text AI `/metrics` covers Ask and Research duration by outcome and top uncached reranker-score buckets. Compute p50/p95 from histogram buckets, and track `not_found` relative to completed outcomes. Ollama queue health and logs are separate scheduling signals. [Monitoring instructions and PromQL](10_Deployment_Handbook.md#monitoring-ask-and-ingestion) · [Prometheus histogram documentation](https://prometheus.io/docs/practices/histograms/)

### Upgrade and offline operations

- Back up the current PostgreSQL database, uploads, Qdrant collections, and encryption key. Let the migration container complete before starting the updated backend. The citation-warning migration adds an empty-default `unsupported_sentences` array to history. Existing entries start with no stored warnings from the new checker.
- Use a fresh isolated deployment to trial an encoder/index change, exercise authorization and previews, and compare latency and citations. Vector-size checks protect against incompatible indexing, but equal dimensions cannot identify a change in semantics.
- Build an offline bundle on a connected machine of matching target architecture. Preload the images, models, tokenizer, BM25, and OCR assets and verify the bundle on the target. Use the isolated network profile and no-egress checks for the scoped workflows. Native local inference and a verified air-gapped deployment are different operational outcomes.
- Verify live SSO callbacks, backup restore, connector scopes, metrics scraping, and target hardware capacity before organizational rollout. GPU memory and p95 depend on workload, context length, model residency, driver, and hardware.

[Warning migration](../apps/backend/src/prisma/migrations/20261230100000_store_answer_citation_warnings/migration.sql) · [Upgrade procedure](10_Deployment_Handbook.md#upgrades) · [Air-gapped bundle and verification](13_Air_Gapped_Deployment.md)


## 13. APIs, data contracts, and repository map

### Entry points

| Operation | Browser or public API | Internal path or behavior |
| --- | --- | --- |
| Create account or session | `/signup`, `/login`, `/auth/*` | Express auth, PostgreSQL account and session records |
| Ask documents | `/app/ask` → `POST /ai/ask` | `POST /ask` on text AI. SSE for the app or JSON. Historical date and claim verification flags share this path |
| Research | Research mode in Ask | Backend forwards eligible requests to `POST /research` |
| Auto route and SQL | Ask source selector → `POST /ai/route/classify` or `POST /ai/sql/ask` | Text service route classifier, schema-policy checks, and `POST /sql/ask` |
| Upload and processing | Documents at `/app/upload` → `POST /ai/ingest` | Backend durable job, protected `POST /ingest` on text AI, and optional `POST /visual/ingest` |
| Citation preview and history | `GET /ai/history`, `GET /ai/documents/:id/preview`, `GET /ai/documents/:id/page-image/:page_num` | Current grant and edition checks. Answer copy and citation-access operations have separate checks |
| Compare and Spreadsheet Query | `/app/compare`, `/app/spreadsheet-query` | `POST /ai/compare` and `POST /ai/documents/:id/spreadsheet-query` call the corresponding AI operations |
| Permission Simulator | `/app/permission-simulator` | Checks document eligibility and matching text under the caller's current access |
| Source connectors | `/app/source-connectors` and `/app/integrations` | `/connectors` configuration, Drive authorization and import actions at `/integrations`, background sync |
| Model Registry | `/app/admin?tab=models` | `GET /api/model-registry` shows workspace providers and models. `POST /api/model-registry/providers/:id/probe` discovers models and optionally pulls a tag for a local Ollama provider. `POST /api/model-registry/ollama/pull` is the direct live-progress relay. Registry routes require `workspace:manage` |
| Public Ask | `POST /v1/ask` with a scoped bearer key | Live document Ask. Up to 2,000 question characters. Public API keys are valid for their documented limited surface |
| Organization identity | `/sso/*` and `/scim/v2/*` | Organization-bound IdP flow and provision/deprovision operations |
| Operations | Backend and text AI `GET /health`, protected `GET /metrics`, backend `GET /ops/metrics` | Liveness and aggregated behavior by service |

The Express backend is the browser's API. Text/visual HTTP routes are internal service surfaces. The complete authority for route method, required permissions, and response fields is the corresponding router. [AI router](../apps/backend/src/routes/ai.routes.js) · [Public routes](../apps/backend/src/routes/publicApi.routes.js) · [Application mounts](../apps/backend/src/app.js) · [Frontend routes](../apps/frontend/src/App.jsx) · [Text service schemas](../apps/ai-service/main.py)

The direct Ollama pull relay accepts a JSON body with `model`. It converts Ollama's newline-delimited JSON into Server-Sent Events, passes progress and errors to the browser, and emits a terminal `done` event when the upstream stream closes normally. The frontend refreshes `GET /models` when it receives `done`. The relay attempts to record `model.pull` on normal completion. Use the refreshed inventory to verify the tag after a pull. [Registry routes](../apps/backend/src/routes/modelRegistry.routes.js) · [Ollama streaming format](https://docs.ollama.com/api/streaming)

### Important records and fields

| Data domain | Examples and purpose |
| --- | --- |
| Tenancy | `Organization`, `Workspace`, `Department`, `OrganizationRole`, `User`, `UserAuthorizedDepartment`. Store identity, scope and grant relationships for application decisions |
| Documents | `Document`, `DocumentVersion`, `DocumentFolder`, `DocumentRoleAccess` and folder grants. Store logical document identity, edition, parent folder, access revision, active index version and publication metadata |
| Workflows | `DocumentDraft`, `DocumentIngestJob`, `DocumentIndexOperation`, `DocumentIndexCleanup`, `AiRequestProgress`. Track transient work in durable state where recovery is needed |
| Ask and feedback | `AiConversation`, `AiAnswerHistory`, `AiConversationShare`, `AiEvaluationFeedback`, `SavedPrompt`, `ChatProject`, `TeamAssistant` and source links. Store history and scoped evidence, defaults, or feedback |
| Source and model configuration | `DataSource` and table/column/row policy models, `ConnectorSource`, `ConnectorFile`, `IntegrationToken`, `ModelProvider`, `ModelConfig`, `ModelUsage`, `ModelEvaluation` |
| Federation and governance | `RefreshToken`, `PublicApiKey`, `FederatedIdentity`, `SsoExchange`, `AuditLog`, `DocumentAccessRequest`, subscriptions and knowledge pages |

**Read these fields separately.** A document's uploaded **edition** helps people identify what they read. `index_version` selects the current physical vector revision. `access_version` changes when access decisions can become stale and is checked before release. `version_num` in payloads can come from semantic version detection in the filename or first page. `chunk_id` identifies one point, with `chunk_index` used for neighbor lookup. Citation `source_num` identifies a slot in one answer's context. An answer can carry `has_answer`, `conflict`, `claim_status`, `unsupported_reason`, `unsupported_sentences`, and `context_document_versions` as appropriate to its path. [Prisma schema](../apps/backend/src/prisma/schema.prisma) · [RetrievedChunk contract](../apps/ai-service/retrieval/schema.py) · [Ask response schema](../apps/ai-service/main.py)

### Find the implementation quickly

| Question | Start here |
| --- | --- |
| How does the browser authenticate, send requests, and handle stream state? | [API client](../apps/frontend/src/lib/apiClient.js), [auth state](../apps/frontend/src/lib/AuthContext.jsx), [Ask UI](../apps/frontend/src/pages/Ask.jsx) |
| Where are role, grant, and identity decisions made? | [Auth middleware](../apps/backend/src/middleware/auth.middleware.js), [principal mapping](../apps/backend/src/services/userPrincipal.js), [document authorization](../apps/backend/src/services/documentAuthorization.js) |
| Where do text search and LLM calls happen? | [Text service](../apps/ai-service/main.py), [hybrid retrieval](../apps/ai-service/retrieval/service.py), [generator](../apps/ai-service/generation/generator.py) |
| Where are PDFs and Office files understood? | [Ingestion](../apps/ai-service/ingestion), [chunking](../apps/ai-service/chunking), [visual service](../apps/ai-service-visual) |
| Where do SQL policies and schemas come from? | [Data-source controllers](../apps/backend/src/controllers/dataSource.controller.js), [data-source authorization](../apps/backend/src/services/sqlSourceAuthorization.js), [tenant SQL](../apps/ai-service/generation/tenant_sql.py) |
| Where are model choices and credentials? | [Model Registry routes](../apps/backend/src/routes/modelRegistry.routes.js), [provider controls](../apps/backend/src/services/modelRegistry.js), [AI provider adapters](../apps/ai-service/generation/providers.py) |
| Where are tests, fixtures, and deployment tooling? | [CI workflows](../.github/workflows), [AI tests](../apps/ai-service/tests), [backend tests](../apps/backend/tests), [baseline](../baseline), [operations tools](../ops) |
| Where is public product documentation? | [Website documentation entry](../apps/website/docs/index.html), [docs enhancements](../apps/website/src/DocsEnhancements.jsx), and the service handbooks in this folder |
| Where are project changes and contribution policies recorded? | [Changelog](../CHANGELOG.md), [contribution guide](../CONTRIBUTING.md), [code of conduct](../CODE_OF_CONDUCT.md), and [security policy](../SECURITY.md) |

## 14. Evaluation and verified results

### How EKIP measures quality

| Metric or check | What it measures |
| --- | --- |
| Recall@k | Whether requested evidence reaches the top `k` candidates. Tests must define what counts as gold evidence for that fixture |
| Hit@1 and MRR | First-ranked correct result and reciprocal rank. Useful for comparing retrieval configurations and visual search |
| Reference answer accuracy | Whether the answer contains required facts and preserves conditions. A human/reference review and an LLM judge can disagree |
| Citation precision and faithfulness | Whether cited evidence supports the claims under the evaluation rubric. Report counts and denominators when few answers are emitted |
| Abstention and conflict | Whether the pipeline declines unanswerable requests and reports conflicting accessible evidence appropriately |
| Edition evidence accuracy | Whether citations identify the expected edition and avoid evidence excluded by the fixture's version scope |
| Access isolation | Whether forbidden passages, citations, or fixture-specific text remain absent under test roles. A finite regression test measures the covered behavior |
| Latency, throughput, and memory | Record timing boundary, median and tail latency, model load/cold start, CPU/GPU hardware, model size, queue wait and concurrency |

### Evidence worth presenting

| Check | What the repository records | How to present it |
| --- | --- | --- |
| Deterministic text fixtures | 12 access-isolation and 4 version questions on the documented run. Both gates pass against checked-in baselines | They use disposable Qdrant and deterministic stand-ins for models. This tests routing/evidence behavior on known inputs and cannot establish overall answer accuracy |
| Historical head-to-head | EKIP hybrid rerank, naive BM25, and Haystack on the same 12 questions twice. Reference review counted 8/8, 7/8 and 6/8 complete answers, respectively. Median pipeline latencies were 596, 392 and 350 ms. Zero detected leaks in 72 test requests | Explain the small synthetic corpus, matched generation stack, and disagreement between reference review and the LLM judge. This was a specific recorded run |
| English/Malayalam retrieval | Multilingual E5 small with mMiniLM ranked the correct passage first on 18/18 synthetic questions, compared with 7/18 for the default pair. Median embedding plus reranking changed from 59 to 106 ms | This component benchmark covers three query groups and excludes production ingestion, full retrieval, authorization and answer generation |
| PostgreSQL SQL benchmark | The 6 GB RTX 3050 run measured Code Qwen 3B at 19/30 and 1.68 s median, Code Qwen 7B at 17/30 and 2.60 s, and Llama 3.2 3B at 16/30 and 2.26 s | This measured result motivates trying the smaller coder model on similar hardware. The default configuration still names 7B. Real schema quality and domain vocabulary can change results |
| Visual benchmark | Scripts measure MaxSim retrieval and separate end-to-end visual smoke checks | Report device, model revisions, profile, quantization, cold or warm residency, page count, and timing boundaries. The component benchmark measures MaxSim retrieval |
| Runtime checks | AI pytest, backend Jest/Supertest, frontend Node tests and build, schema validation, Qdrant/PostgreSQL integration jobs, visual service checks, and RAG baseline comparison | Integration tests can be skipped without their service configuration. Report whether weights, live dependencies and target hardware were exercised |

[Text RAG results](RAG_Evaluation_Results.md) · [Head-to-head and reviewed answers](../baseline/HEAD_TO_HEAD.md) · [Multilingual benchmark](../apps/ai-service/benchmarks/multilingual/README.md) · [Text-to-SQL benchmark](../apps/ai-service/benchmarks/text_to_sql/README.md) · [Visual benchmarks](../apps/ai-service-visual/benchmarks/README.md)

**Reproduce the fixture gates** in the AI service Python environment from the repository root.

```sh
python evaluate.py --variants hybrid-rerank --output metrics.json --details eval-details.json
python compare_metrics.py --baseline baseline/metrics.json --current metrics.json
python evaluate.py --fixture question_set_versions.json --variants hybrid-rerank --output versions-metrics.json --details versions-details.json
python compare_metrics.py --baseline baseline/versions-metrics.json --current versions-metrics.json
```

`ci.yml` checks language/runtime components and integration suites. `ci_eval.yml` guards fixture regressions. `nl-to-sql-ci.yml` exercises structured data policies and fixtures. `visual-ci.yml` checks the visual service. The site trigger workflow is separate from the application tests. [CI](../.github/workflows/ci.yml) · [RAG CI](../.github/workflows/ci_eval.yml) · [SQL CI](../.github/workflows/nl-to-sql-ci.yml) · [Visual CI](../.github/workflows/visual-ci.yml) · [Site rebuild workflow](../.github/workflows/trigger-site-rebuild.yml)

## 15. Known gaps and deployment acceptance

| Area | Current constraint and evidence to collect |
| --- | --- |
| Complex documents | Text extraction and heuristic layout can miss reading order in multi-column PDFs, unusual tables, diagrams, or noisy scans. Check representative originals, page routes, citations, and visual fallback |
| Language coverage | Default dense/reranker pair and text OCR are English-oriented. Multilingual retrieval is configurable. Validate OCR, language and code-switching separately from generation and UI language coverage |
| Index migration | A different dense encoder or passage format needs a planned build of a fresh compatible index. The normal connector delta detects changed files and re-indexes the changed files as units |
| Retrieval tuning | Source-conditioned thresholds, the current evidence budgets, and approximate BPE windows can affect recall. Context generation is optional and its material effect depends on the selected passage representation |
| Grounding | Numeric evidence checks and exact evidence quotes help catch certain errors. General semantic entailment, arithmetic, and correct use of evidence under all conditions need independent evaluation and review |
| Query planning | Research is bounded, and standard Ask has one low-score rewrite. Open-web search and stored Agent Actions remain outside the active execution path. Public lookup and private evidence would need different provenance and data-handling controls |
| Knowledge operations | Knowledge Gaps uses normalized question grouping. Admin diagnostics show ranked chunks and traces, with no general indexed-chunk editor for arbitrary documents |
| Authentication and operations | Admin reset issues a temporary password rather than running an SMTP recovery flow. Confirm live IdP behavior, service-network restrictions, backup restore, no-egress acceptance, and sustained workload performance before relying on them |
| Scale | The reference infrastructure is single-host Compose. Multiple replicas require shared consistent storage, externalized rate limits where needed, correct worker coordination, and per-replica metrics scraping. Model and inference queue sizing is workload-specific |

Useful acceptance checks include current authorization before and after revocation, replacement while queries run, duration and error behavior at expected concurrency, model digest verification, access-safe preview behavior, operator recovery from an isolated backup restore, and separately verified IdP and connector behavior. [Deployment acceptance checks](10_Deployment_Handbook.md#production-deployment-checks) · [Limitations](08_AI_Handbook.md#current-limitations)

## 16. Demo, reviewer questions, and glossary

### Public site demo and documentation

- The landing page's citation example uses two built-in sample excerpts. Selecting a citation swaps the source passage, highlights the supporting line, and shows its filename, edition, page, and supersession note when present. The sample runs in the visitor's browser. To demonstrate retrieval from uploaded material or exercise role checks, use the signed-in demo below. [Citation sandbox component](../apps/website/src/CitationSandbox.jsx)
- The public docs offer installation tabs for **CPU Text Stack**, **GPU Visual Stack**, and **Windows / WSL 2**, along with copy buttons, previous and next section links, and a model sizing table. Use the [clean setup](#clean-local-setup) for explicit Compose service targets. Treat the model sizing examples as planning estimates and measure the selected model, quantization, and context length on the intended host. [Public documentation](../apps/website/docs/index.html) · [Docs enhancements](../apps/website/src/DocsEnhancements.jsx)
- Open the docs search with **Ctrl+K** or **Cmd+K**. It builds a browser-side index of section headings, subsection headings, short excerpts, and recognized environment variables. Results use case-insensitive text matching and jump to the containing section. [Docs search source](../apps/website/src/DocsEnhancements.jsx)

### A short demo using synthetic data

1. Sign in as the workspace owner. Upload a short TXT policy containing an allowance, an effective date, and an approval condition. Wait for **Indexed**.
2. Ask `What documents can I access?` and confirm the new file appears. Ask for the allowance, open its citation and confirm all three details in the passage. Ask an unsupported question and show the abstention.
3. Use an authorized lower-privilege account or the Permission Simulator to show a different access scope. A restricted result should remain absent without naming protected files.
4. Add or link a newer policy edition. Demonstrate current policy lookup, comparison between authorized versions, and an `as of YYYY-MM-DD` question with retained publication metadata.
5. Optional. Show an allowed PostgreSQL query with a result chart, or run a safe aggregate against a retained workbook. Use the Permission Simulator to demonstrate document eligibility, and the metrics guide to explain latency and abstention.

[Demo corpus](../apps/ai-service/tests/fixtures/demo_corpus) · [Project demonstration](project/README.md) · [Public initialization guide](../apps/website/docs/index.html)

### Common reviewer questions

1. **How do you prevent data leaks between departments?** The application derives the principal from a verified session. PostgreSQL produces the allowed document set and current access revisions, Qdrant filters before retrieval, and the services recheck authorization before generation and release. Shared chat has its own viewer check. Tests cover specific scopes and races. A deployment still needs access and infrastructure validation.
2. **What changes on revocation or delete?** The live database state stops authorizing the document, while background work propagates ACL changes or deletes stale derived artifacts. The release check catches stale access revisions before returning more material.
3. **Why use both BM25 and vectors?** Vector similarity can find equivalent phrasing. BM25 helps with exact vocabulary. RRF combines their ranks, and a cross-encoder compares query and passage jointly over a manageable shortlist.
4. **Why choose this model size?** A 4B local default and 3B fallback fit the reference goal of accessible self-hosting. Larger models can be worth evaluating for quality under a larger power and memory budget. Context length and quantization change resource usage, so compare actual deployments.
5. **How do you reduce hallucinations?** Use a narrow authorized context, a grounding prompt and abstention behavior, exact quote checks where applicable, and literal fact warnings. Review the cited evidence for claims that require high confidence.
6. **Can it run on CPU only?** Yes, the text-only reference services run without the optional visual service. Local model response time depends on CPU and memory. For scanned documents, CPU OCR can recover text on supported pages. Unresolved image pages require the separate visual path to answer from the image.
7. **Why no internet search for Ask?** Public search would not know the private policy, its edition, or a viewer's live grants. EKIP uses controlled workspace evidence and named connectors. Ask currently rejects public web searches even though adapters exist.
8. **Are you using LangChain, CrewAI, or Kubernetes?** Current request and job orchestration are explicit Node/Python flows and PostgreSQL workers. Compose orchestrates service deployment. The code's own module contracts make scope checks and streaming visible.
9. **Does a multilingual model solve multilingual documents?** It improves the fit for multilingual semantic retrieval if indexed and evaluated accordingly. OCR language, sparse analyzer behavior, reranking, generation, and UI language are separate parts of the system.
10. **How is SQL kept safe and useful?** Authorized schema is supplied to a code model, SQLGlot checks structure and allowed objects, row policies are bound server-side, and PostgreSQL executes with read-only credentials and timeout limits. Spreadsheet Query separately reads a retained file using a bounded SQLite engine.
11. **What should the benchmark numbers mean?** Name the fixture, versions, model, hardware, sample count, metric, and timing boundary. A deterministic fixture can show regressions in the pipeline. A live pilot with representative content is needed for operational or accuracy claims.
12. **What can we add later?** Representative multi-column parsing fixtures, a viewer-safe chunk inspector, tested model-specific thresholds, staged encoder migration tooling, and live operational acceptance provide measurable next improvements.

### Glossary

| Term | Meaning here |
| --- | --- |
| RAG | Retrieval-augmented generation. Fetch evidence, then supply it to the answer model |
| Chunk | A searchable passage or row slice that carries source metadata |
| Embedding | A vector representation of text or images used for similarity search |
| Bi-encoder / cross-encoder | Separate representations for fast candidate search, or joint query–passage scoring for shortlisted candidates |
| BM25 / IDF / RRF | Lexical ranker, rare-term weighting, and fusion of candidate ranks |
| OCR / VLM / MaxSim | Optical character recognition, vision-language model, and token-wise visual similarity matching |
| RBAC / ACL / tenant | Role-based access control, access-control list, and organization/workspace isolation boundaries |
| SSE | Server-Sent Events. The app receives progress, visible answer text where permitted, and the final citations payload |
| SQL AST | Parsed abstract syntax tree. EKIP checks structure and authorized objects before execution |
| Edition / index revision / access revision | Human-visible version, active vector publication identifier, and authorization freshness marker |
| Abstention | A response that states the available evidence is insufficient |
| p50 / p95 | Median and 95th-percentile duration over a defined sample or scrape window |
| Air-gapped | A separately provisioned deployment using preloaded assets and network isolation, with a no-egress test for its target workflows |

### Reference handbooks

[System architecture](05_System_Architecture.md) · [Backend](06_Backend_Handbook.md) · [AI](08_AI_Handbook.md) · [Deployment](10_Deployment_Handbook.md) · [Backup and restore](12_Backup_and_Restore.md) · [Air-gapped operation](13_Air_Gapped_Deployment.md) · [Project handbook](01_Project_Handbook.md)

The root changelog groups recorded changes under `[Unreleased]` until they are assigned a release. The contribution guide covers checks and pull requests. Use the security policy's private reporting channel for vulnerabilities and the code of conduct's private maintainer channel for conduct reports. [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) · [Security policy](../SECURITY.md) · [Code of conduct](../CODE_OF_CONDUCT.md)

## 17. Customer-readiness hardening (`release/readiness`)

The `release/readiness` branch (branched from `main` after PR #601) records the following hardening, operations, and verification updates:

| Area | Change | Commit |
| --- | --- | --- |
| Verification | Removed undefined `document.version_number` reference in `PUT /answers/:id/verification` | `56306a3` |
| Signup | Restricted `POST /organizations` to the first organization using `pg_advisory_xact_lock(741852963)` (verified 10/10 concurrent runs on disposable PostgreSQL) | `37dc839` |
| Ingestion limits | Added pre-allocation `MAX_*` limits (`MAX_INGEST_FILE_BYTES`, `MAX_PDF_PAGES`, `MAX_PDF_RENDER_PIXELS`, `MAX_XLSX_UNCOMPRESSED_BYTES`, `MAX_XLSX_CELLS`, `MAX_DOCX_UNCOMPRESSED_BYTES`, `MAX_CSV_ROWS`, `MAX_CSV_CELLS`), dedicated `IngestionLimitExceeded` → HTTP `413`, pixel check on `/preview/pdf-page-image`, Compose & `.env.example` wiring, and backend `413` detail forwarding in `documentFailureStage()` | `25618be`, `5f84bc8` |
| SQL host allowlist | Empty or unset `SQL_SOURCE_ALLOWED_HOSTS` blocks every host in both backend (`sqlSourceConnection.js`) and AI service (`connection_options()`), with updated tests | `7e77f65`, `368d8c7`, `23446eb` |
| Hidden modules | Removed Search Settings, Document Processing, Token Rate Limits, Slack Bots, Actions, Document Sets, and RAG Playground from navigation, routes, and API | `30f99dc`, `03d5e58` |
| Reliability & fixes | Pointed backend `OLLAMA_URL` directly to `http://ollama:11434` for `/api/pull` (verified `all-minilm` pull on disposable `ollama/ollama:0.40.24`); added `str` type checks for `stance`/`status` in `generator.py`; added 15s timeout to `/index/refresh-latest`; replaced `?` with `-` in public API key validation error; extended XLSX `cell_range` beyond header row; removed redundant identical `if/else` in `documentFolders.js` | `8b5794f`, `7706140`, `63fd06a`, `cb0b9cf`, `2d03691`, `39e06d8` |
| Operations & HTTPS | Added Caddy `https` Compose profile with separate `{$EKIP_API_DOMAIN:api.localhost}` and `{$EKIP_DOMAIN:localhost}` host blocks, `.env.https.example`, loopback-default `EKIP_PUBLIC_BIND_ADDRESS=127.0.0.1`, owner recovery CLI (`recover-owner.js` with `--reset-mfa`), `backup.sh`/`restore.sh` wrappers delegating to `ops/backup_restore.py` with writer stop/restart semantics, and `.github/workflows/check-migrations.yml` | `d97ce3e`, `edcdd24`, `95db506`, `0b0892d`, `c361625`, `550701f`, `1662634`, `6f30540`, `eb04a58`, `55c616c`, `7479ebb`, `ec6274d` |

**Verified suites on this branch:** backend (`42 passed, 2 skipped`, `291 passed, 26 skipped`), backend lint (`0 errors`), frontend (`16 pass`), frontend lint (`0 errors`), visual service (`70 passed`), and AI service (`471 passed, 14 skipped` + 2 updated `test_ask_endpoint.py` SQL allowlist tests). Full multi-service HTTPS end-to-end backup/wipe/restore walkthrough and live `recover-owner.js --reset-mfa` execution remain manual acceptance steps.


---

## Recent Platform Updates (Dec 25–26, 2026)

- **Google Drive Sync & Connector Lifecycle (PR #664):**
  - `GET /connectors` exposes sanitized `folder_id`, `folder_path`, `department_id`, and `role_ids` for Drive connectors without leaking remote credentials.
  - Duplicate Drive sync schedules are prevented both in `POST /connectors` (HTTP `409` `DUPLICATE_DRIVE_SCHEDULE`) and at the database level via unique partial index `ConnectorSource_drive_folder_unique` (`20261231100000_unique_drive_connector_folder`).
  - `PATCH /connectors/:id` supports editing `interval_secs`, `department_id`, and `role_ids` in addition to `enabled`; the duplicate `DELETE /:id` handler shadowing `deleteConnector()` was removed.
  - `deleteDocumentFolder()` uses `ignoreSourceAcl: true` so expired or orphaned Drive connector folders and their files can be deleted cleanly from the UI.
  - `ScheduledDriveSync` now uses a full-width table layout, inline Google Drive SVG logo, Edit modal, Delete confirmation explaining document impact, visibility-aware non-overlapping polling, and targets the selected child folder from `Integrations.jsx`.
- **Team Assistants Session Isolation (PR #664):**
  - Added nullable `assistant_id`, relation to `TeamAssistant` (`onDelete: SetNull`), and index `@@index([user_id, assistant_id, updated_at])` on `AiConversation` (`20261231110000_ai_conversation_assistant_id`).
  - `resolveConversation()` persists `assistant_id` on create; `ask()` enforces the saved conversation's `assistant_id` on follow-ups and returns HTTP `409` if the assistant or its authorized documents are unavailable.
  - `GET /ai/conversations` returns `assistant_id` and `assistant: { id, name }`, supports `?assistant_id=` and `?scope=general`, and excludes empty chats (`answers: { some: {} }`).
  - Sidebar **Recents** excludes assistant chats (`!assistant_id`), and `TeamAssistants.jsx` stores `?id=...&thread=...` in the URL with per-assistant chat history and **New chat**.
- **AI Service & Security Hardening (PR #664):**
  - Restored `routing_summary` in `apps/ai-service/main.py` for mixed PDF routing warnings, and updated `test_unsupported_type_raises` to use `.exe` since image extensions are now supported.
  - Replaced polynomial trailing-slash regex `.replace(/\/+$/, '')` in `apps/backend/src/routes/ssoAdmin.routes.js` with a linear-time `trimTrailingSlashes()` helper (resolved 2 High CodeQL ReDoS alerts).
- **Models Dashboard & Document Source Tracking (PR #665):**
  - `apps/backend/src/routes/models.routes.js` now resolves `AI_SERVICE_URL` dynamically, sends `Connection: close`, uses an `8000ms` timeout, and retries once after `250ms` on transient `ECONNRESET`, `ECONNABORTED`, `ETIMEDOUT`, or `EPIPE` errors.
  - Added nullable `source_kind`, `source_connector_id`, and `source_name` columns + indexes on `Document` (`20261231120000_document_source_tracking`) with conservative backfill from `ConnectorFile` → `ConnectorSource` and `source_acl_source_id → 'drive'`.
  - Added `apps/frontend/src/lib/documentDisplayName.js` (`stripHashSuffix`, `sourceLabel`, `displayFolderPath`) with unit tests (`4/4` passing).

---

## 18. Full QA, Fixes & Local Reliability Updates (`fix/qa`, PR #670)

Branched from `main` after PR #665, `fix/qa` addressed confirmed QA bugs and local-stack UX/performance issues.

### Committed & Pushed Fixes (PR #670)

| Area | Change | Commit |
| --- | --- | --- |
| Uploader access | Allowed `/app/upload` in `apps/frontend/src/App.jsx` for users with `documents:upload` even when `canAccessAdmin` is false; added **Documents** link in `DashboardSidebar.jsx` for non-admin uploaders (including upload-only roles without chat); added `<Route path="/admin" element={<Navigate to="/app/admin" replace />} />`; added 4 unit tests in `apps/frontend/src/lib/uploadAccess.test.js` | `5cea759` |
| Analytics consistency | Aligned `queryAnalytics` and `usageAnalytics` in `apps/backend/src/controllers/admin.controller.js` on `AuditLog` (`action = 'search'`, current workspace, 7 UTC calendar days, DB-level `scopedActors` for department admins including legacy entries without `metadata.department_id`). Updated `ai.controller.js` to write `role_id`, `department_id`, `workspace_id`, and `latency_ms` on `ask`, fast path, `compareDocuments`, and `sqlAsk`. Added/updated `analytics-audit-consistency.test.js`, `query-analytics.test.js`, `search-audit.test.js`, and `auth.test.js` | `5cea759` |
| UI key fix | Fixed duplicate React key `'/app/assistants'` in `apps/frontend/src/components/ui/CommandPalette.jsx` using `id: "admin:" + path` | `5cea759` |
| Reranker cold start | Added `model_kwargs={"low_cpu_mem_usage": False}` to both `CrossEncoder` calls in `apps/ai-service/reranking/reranker.py` for `torch 2.14.1+cpu` / `transformers 4.57.6` / `sentence-transformers 5.6.0` | `5cea759` |
| CI fixture fix | Configured sparse vector in `apps/ai-service/tests/test_document_context_authorization.py` (`11 passed in 9.47s`) | `247234c` |

### Local Working-Tree Improvements (Uncommitted)

| Area | Change | File(s) |
| --- | --- | --- |
| Background generation & persistence | Removed `if (streaming) res.on('close', () => controller.abort());` so switching chats mid-stream lets the backend finish saving to `AiAnswerHistory`; added placeholder row (`model: 'generating'`, `answer: ''`, `latency_ms: 0`, `has_answer: false`) updated in place on completion; stale `model: 'generating'` rows older than 3 minutes return a retryable error instead of spinning forever | `apps/backend/src/controllers/ai.controller.js` |
| Per-session chat UX | Replaced single `pending` / `activeRequestRef` / `pendingBuffer` with per-conversation `pendingRuns` state, `activeRequestsRef` (`Map`), and `pendingBuffersRef` (`Map`); preserved sidebar spinner & **Stop** button across chat switches and reloads (merging server-side `model === 'generating'` rows); scoped prompt restoration to `drafts[conversationId]`; removed blank `setHistory([])` flash and smooth-from-top jump on thread switch | `apps/frontend/src/pages/Ask.jsx`, `apps/frontend/src/layouts/DashboardSidebar.jsx`, `apps/frontend/src/components/citations/AnswerResult.jsx` |
| Version diff & multi-file compare | Updated `resolve_version_filter()` so diff questions naming a single versioned file (e.g. *“What changed in investor-update_v3.pdf?”*) automatically resolve to `(v - 1, v)` (e.g. `(2, 3)`), and explicit multi-version filename pairs (e.g. *“Compare investor-update_v2.pdf and investor-update_v3.pdf”*) populate `numbers` and set `compare = True` | `apps/ai-service/retrieval/ask.py` |
| Visual fallback & `unload_colpali` | Broadened visual fallback guard in `apps/ai-service/main.py` to return visual results when `sources` and `answer` are non-empty; added `[visual] result` logging; guarded `unload_colpali()` in `apps/ai-service-visual/visual/colpali_embedder.py` to respect `VISUAL_KEEP_LOADED` | `apps/ai-service/main.py`, `apps/ai-service-visual/visual/colpali_embedder.py` |
| Generation token budget | Raised `MAX_TOKENS` in `apps/ai-service/generation/generator.py` and `num_predict` in `apps/ai-service/generation/providers.py` from `512` to `4096` so `qwen3.5:4b` completes multi-version comparisons without truncating mid-answer | `apps/ai-service/generation/generator.py`, `apps/ai-service/generation/providers.py` |

### Local GPU / Hardware Tuning Notes (6 GB VRAM)

- **Keep `VISUAL_KEEP_LOADED=false` on 6 GB VRAM GPUs.** Keeping ColPali resident alongside Ollama `qwen3.5:4b` causes GPU layers to spill to system RAM, slowing Ollama from **~40–45 tokens/s** down to **6–12 tokens/s**.
- **Model choice for SQL accuracy:** Keep `qwen3.5:4b` rather than downgrading to a 3B model for SQL workflows; 3B models showed noticeably weaker SQL generation accuracy in local testing.
- **Expected local latency:** With `VISUAL_KEEP_LOADED=false` and `qwen3.5:4b` (~42–45 t/s), Qdrant retrieval runs in **~5 ms**, single-document summaries complete in **~13–23s**, and multi-version comparisons complete cleanly with citations once `MAX_TOKENS` allows full generation.
- **Test-environment isolation:** Automated tests run against disposable PostgreSQL (`localhost:5433`: `ekip_e2e`, `ekip_jest`, `ekip_clean`) and Qdrant (`http://localhost:6340`), never against the developer's primary `5432` / `6333` instances.

### Verified Checks (Latest Runs)

- **Frontend:** `npm test` — **27/27 passed**; `npm run build` — **passed** (`788ms`).
- **AI Service (`retrieval/ask.py`):** targeted `pytest -k "version or ask or compare"` — **95 passed, 0 failed**.
- **PR #670 CI fix:** `test_document_context_authorization.py` — **11 passed in 9.47s**.
