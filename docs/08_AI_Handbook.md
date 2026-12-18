# AI Handbook

This handbook covers the text RAG service (`apps/ai-service`, port 8000) and
the optional visual service (`apps/ai-service-visual`, port 8001). Both use
Qdrant. Text generation uses a local Ollama model; visual question answering
uses the visual service's model stack.

## Services and models

| Service/model | Purpose |
| --- | --- |
| FastAPI text service | Parsing, indexing, retrieval, reranking, answer generation, comparison, routing, NL-to-SQL |
| `all-MiniLM-L6-v2` | 384-dimensional text embeddings |
| `cross-encoder/ms-marco-MiniLM-L-6-v2` | Passage reranking |
| Ollama `llama3.2:3b` | Local text answer generation, routing, and optional contextualization |
| Ollama `qwen2.5-coder:7b` | Default local NL-to-SQL model (configurable via `SQL_MODEL`) |
| FastAPI visual service | Scanned-page indexing and image-grounded QA |
| `vidore/colpali-v1.2` | Visual page embeddings |
| `Qwen/Qwen2-VL-2B-Instruct` | Visual question answering |

Model downloads can consume substantial disk space and memory. The visual
models have significantly higher compute requirements than the text pipeline.

## Text pipeline

### Ingestion

Uploads and manual re-index requests return HTTP `202 Accepted` after saving
the source file and queuing a PostgreSQL job. Google Drive imports queue the
same jobs after download. The backend runs one worker per instance. Backend
instances must share `UPLOAD_STORAGE_DIR` so any worker can read the saved file.

The Upload page shows the queued or current indexing stage and delayed retry
status. Transient failures get up to three attempts. A worker can reclaim a job
whose lease expires. Use **Retry indexing** after a terminal failure. A
re-index keeps the previous searchable version until publication succeeds.

Re-upload a file with the same name, uploader, department, folder and role
grants to replace it. EKIP compares SHA-256 hashes in that scope. An unchanged
indexed upload returns HTTP `200` and reuses the document. An identical
pending upload reuses the queued job. A different upload queues a replacement
and keeps the active source available for preview and retrieval. A failed
replacement can be retried from the Upload page or by uploading the file again.

Search uses the active version from PostgreSQL before ranking text or images.
After switching versions, the worker deletes the retired vectors, page images
and replaced source file. Cleanup is retried independently if it fails.

**Versions** on the Upload page shows publication history. A content
replacement creates the next numbered edition. Re-indexing the same source
keeps its edition number. The version record survives cleanup of the old
source and vectors. A citation keeps its edition label after replacement, and
preview checks that edition before opening a file. Users with document search
and re-index permission can link the current edition to another readable
document's current edition using **Supersedes**. The relationship targets
that exact edition.

Retrieval skips staged text and visual points. Uploads and text queries can run
while an indexing attempt parses and embeds a document. Visual queries share
the accelerator with indexing and can acquire it between page embeddings.

The text service accepts PDF, DOCX, XLSX, CSV, and TXT. The detector checks file
type signatures in addition to the filename extension (`%PDF` for PDF, `PK\x03\x04`
for DOCX/XLSX). Parsers extract page, table, or sheet-row content (with delimiter
sniffing for CSV and `sheet_name` / `cell_range` locations for XLSX and CSV).
Each PDF page records a route: native text, EasyOCR, or visual indexing. Pages
with little native text try EasyOCR first; only unresolved pages go to ColPali.
The ingest response returns page route and outcome, and the document stage
records a compact per-page routing summary. Native-text PDF pages without
rotation or hidden-text omissions also record normalized `word_boxes` so
citations can map exact quote bounding boxes (`coordinates`) for region
highlighting.

Content is split into small child chunks at detected headings, sections, and
table rows without crossing page boundaries. Each child carries a parent ID and
bounded parent text from the same section, table, or sheet row group. The child
is retrieved and cited. Parent text can help interpret it during generation,
but is not citation evidence. It comes from the same authorized document
version as its child. `CHUNKING_STRATEGY=sliding` selects the legacy baseline.
Parent expansion is disabled by default; set `PARENT_CONTEXT_ENABLED=true` to
pass parent text to the answer model. See the
[chunking ablation](../apps/ai-service/benchmarks/parent_child/README.md).

Chunks are embedded and stored in the `ekip_documents` Qdrant collection with
citation metadata and access-control payload fields.

PDF tables are extracted into cell rows and Markdown. Each table records its
page and PDF point-space bounding box; table text is removed from the prose
before the Markdown representation is added. PDF parsing runs inside the
persistent ingestion job and on a worker thread. The optional PyMuPDF/Docling
fidelity, speed, and memory harness is in
`apps/ai-service/benchmarks/table_extraction/`.
When enabled, `llama3.2:3b` generates a short context line for each chunk using
nearby text from the same page. Dense embeddings, BM25 and reranking use the
context line with the chunk. Qdrant keeps the original chunk separately for
citations and answer verification. Context is retrieval metadata, not answer
evidence. Context generation failures leave that chunk indexed without added
context. Reranker passage input is capped at 512 tokens with the model tokenizer;
context is trimmed first, then source text only when it exceeds the limit.
Ingestion logs report context generation time, model token counts, and failures.
Contextual retrieval is experimental and disabled by default. Enable it with
`CONTEXTUAL_RETRIEVAL_ENABLED=true`. Set `CONTEXTUALIZATION_MODEL` to select
another local Ollama model. The initial live comparison did not show a reliable
quality gain; see the [benchmark notes](../apps/ai-service/benchmarks/contextual_retrieval/README.md).

Chunks are stored in the `ekip_documents` Qdrant collection with citation
metadata and access-control payload fields.

PDF extraction omits nonpainting and fully transparent text. DOCX extraction respects hidden runs and their styles. XLSX extraction skips hidden sheets, rows, columns, and values with the hide-all number format. Ingestion reports these omissions and removes recognizable model-directed instructions while retaining normal document procedures. Re-index previously uploaded files to apply parser-level filtering to their stored chunks.

For scanned/image-based PDFs, the AI service sends only visual-routed page
numbers to `POST /visual/ingest`. The visual service indexes pages independently
and returns indexed and failed page numbers. Failures appear in the document
stage and response; text and OCR pages remain indexed when visual page handling
fails.

### Answering

The `/ask` flow:

1. Validates the request and RBAC context supplied by the backend (and rewrites
   follow-ups into standalone search queries when `conversation_context` is supplied).
2. Retrieves only passages matching organization, workspace, department, and
   allowed roles (plus active `IndexScope` revisions and supersession links).
3. Combines dense and BM25 sparse results using reciprocal-rank fusion (`k=60`).
4. Reranks candidates with a cross-encoder (`top_n=4`, or `8` for `verify_claim`),
   rechecking PostgreSQL grants before generation.
5. Assesses reranker confidence (`RAG_MIN_RERANKER_SCORE`, `RAG_MIN_RERANKER_MARGIN`)
   and permits one rewritten-query retry if confidence is low or the draft lacks
   verified support.
6. Asks Ollama to select exact supporting quotations from the retrieved context
   (or classifies a claim as `supported`, `contradicted`, or `not_found` when
   `verify_claim=true`).
7. Extracts `[SOURCE N]` markers into document/page/sheet/cell-range citations
   with quote `coordinates` and checks sentence-level support (`unsupported_sentences`).

When parent expansion is enabled, the prompt carries bounded parent text beside
each child. The model must quote only child text, and quote verification checks
the original child before release.
Sparse retrieval still uses per-query `rank_bm25` over authorized chunks. The
Qdrant 1.20.0 persistent BM25 and native sparse-vector comparison is isolated
in `apps/ai-service/benchmarks/sparse_index/`; production retrieval stays on
the current path until that evaluation and its access-lifecycle checks pass.

The text service returns only quotations that the backend can verify are
present in the retrieved chunks; malformed or unsupported quotations produce
an abstention. It does not return a generated paraphrase as factual prose.
The generation prompt separates the question from retrieved document data in JSON. It omits recognizable model-directed text from legacy chunks and verifies each quote against both the supplied excerpt and the original chunk. Visual page labels are also JSON data, paired with their page images.
Visual Q&A still uses the local vision model on retrieved page images and
requires a source-page citation, but its generated interpretation is not
machine-verified against OCR text.

If retrieved editions include an explicit successor and predecessor that
the caller can both read, the answer pipeline uses the successor's evidence.
A successor outside the caller's scope does not suppress readable evidence.
When retrieved sources disagree under the same conditions, the answer
shows both cited editions and abstains from a single conclusion. Text
disagreement requires exact quotations from two distinct authorized documents.
The text pipeline drops candidates with negative cross-encoder scores and
directly compares differing quantities in otherwise identical relevant
statements. Visual disagreement cites both authorized page images.

Run the edition fixture with `python evaluate.py --fixture question_set_versions.json --variants hybrid-rerank`.
The pull-request gate checks exact source editions for agreement,
supersession and contradiction, plus citation coverage for conflicts.

### RAG Playground

Open **RAG Playground** in the sidebar with `documents:search` and `roles:manage` access. Choose a search-enabled role and its department, enter a question, and run the query. Owners can also inspect the Owner role within the current workspace.

Use **Retrieval tuning** to adjust candidates per retriever, fused top-k, prompt passages, fusion weights, and score cutoffs for one run. Dense and BM25 show the authorized candidates before score cutoffs. RRF shows the weighted merge, and Reranker shows which scored passages reached the final prompt. The trace includes the exact messages sent to the model, the cited answer, and stage timings. Playground runs are kept out of answer history.

Both the selected role and the caller must be able to read each passage. The backend rechecks document access versions before releasing a trace. [Demo questions](../apps/ai-service/tests/fixtures/demo_corpus/questions.json)

### Permission Simulator

Open **Permission Simulator** with document search and either user management or role management access. User mode uses the selected account's effective departments and role. Role mode uses the selected department or, for Owner, the current workspace. The available modes follow your management permissions.

Run a query to see document eligibility and matching text chunks. The document list includes only files you can read. Exclusion reasons cover department scope, document or inherited folder grants, disabled search, and text indexing. The simulator runs retrieval only and makes zero generation calls. [Demo corpus access expectations](../apps/ai-service/tests/fixtures/demo_corpus/manifest.json)

## Authorization in retrieval

Access metadata is attached to each Qdrant point during ingestion. The
retrieval service filters before returning candidate passages to ranking or
generation. The key fields are:

| Field | Meaning |
| --- | --- |
| `org_id` | Owning organization |
| `workspace_id` | Owning workspace |
| `department_id` | Owning department |
| `allowed_roles` | Roles allowed to retrieve the content |
| `uploaded_by` | Uploader identifier |

Additional fields hold the document ID, filename, file type, page, chunk index,
and text used for answer citations. The backend is responsible for deriving
the caller's identity from its verified authentication token.

Text and visual answering check PostgreSQL grants after retrieval and compare document access versions just before generation. Stale index grants and documents whose access changed stay out of model input. A failed authorization check stops that pipeline. Before releasing an answer, the backend reads the caller's current role and permissions again and checks the versions of every context document, including uncited sources. [PostgreSQL regression tests](../apps/backend/tests/document-context-postgres.test.js)

Dense, BM25 and visual searches use the current PostgreSQL document scope
before reading Qdrant. Direct and inherited grant changes save the new scope
and a durable index operation together. A worker applies the latest grants
to text, visual and MaxSim points. The ACL revision prevents a delayed update
from restoring an earlier grant.

Deletion removes the PostgreSQL record and queues cleanup in the same
transaction. Cleanup covers all three Qdrant collections, rendered pages,
and active, staged and retired source files. HTTP `202` means physical
cleanup or ACL synchronization is pending and will retry automatically.
Rendered-page responses disable browser caching so each preview checks
current access.

When the semantic cache in item 59 lands, invalidate affected entries on
these committed grant changes and deletions. Check current permissions and
document access versions on cache hits, including every context document.

## Qdrant collections

| Collection | Content | Vectors per point |
| --- | --- | --- |
| `ekip_documents` | Text chunks | One 384-dimensional vector |
| `ekip_visual_documents_maxsim` | Rendered PDF pages | A 128-dimensional vector per ColPali token |
| `ekip_visual_documents` | Visual pages indexed before MaxSim | One 128-dimensional vector |

Collections are created by their respective embedding services as needed.
Keyword payload indexes support tenant, workspace, department, role, and
document filters. Startup creates missing indexes on existing collections.
Qdrant data is persisted by the Compose volume in the Docker setup.

Visual search ranks new pages by Qdrant MaxSim. It divides the sum of the
best per-query-token cosine matches by the query token count for reporting.
Older pages can fill remaining result slots using their original cosine
ranking. Use the document's **Re-index** action to rebuild its visual
embeddings for MaxSim from the original PDF.

## HTTP APIs

### Text service (`:8000`)

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Health response |
| `POST /ingest` | Parse, sanitize, chunk, embed, and index a multipart upload |
| `POST /ask` | Retrieve authorized content and generate a cited/conflict-aware answer (supports `conversation_context` and `verify_claim`) |
| `POST /route/classify` | Classify a question into `documents`, `sql`, or `both` within caller routes |
| `POST /compare` | Compare two distinct authorized documents and return cited shared points, differences, and conflicts |
| `POST /sql/ask` | Generate, validate, and run a read-only PostgreSQL SELECT query |
| `POST /data-sources/introspect` | Introspect external PostgreSQL schema metadata |
| `POST /playground` | Role-scoped retrieval/rerank/prompt trace for RAG Playground |
| `POST /permission-simulator/retrieve` | Zero-LLM chunk retrieval for Permission Simulator |
| `POST /preview` | Return extracted pages/sheets for DOCX, XLSX, CSV, and TXT |
| `POST /preview/pdf-page-image` | Render an authorized PDF page as a no-store JPEG image |

Ingestion takes the file, document identifier, RBAC metadata, and the
forwarded user token. Ask requests include query, RBAC context, token, and
request/progress information as used by the backend.

#### Structured SQL results

The structured result for `POST /sql/ask` carries the data for the results table
and chart, alongside `sql`, `row_count`, and `summary`. It returns up to 100 rows
in query result order. `row_count` counts the rows included in the response.
Set `SQL_MAX_ROWS` to control how many rows a generated PostgreSQL query can
return before the response cap is applied. The query cap defaults to 1,000.

| Field | Format |
| --- | --- |
| `columns` | Array of unique column names in display order. |
| `rows` | Array of JSON objects. Each row has one value for every name in `columns`, with SQL `NULL` represented as JSON `null`. Use `[]` for an empty result and retain the column names. |
| `truncated` | Boolean. `true` when the row cap omits at least one row from the query result. `false` when all rows are included, even if the result size equals the cap. |
| `chart_hint` | Optional chart recommendation, represented by `null` or an object with `type` (`bar`, `line`, or `pie`), `label_column`, and `value_column`. Both column names must appear in `columns`, and the value column supplies numeric data. |

All four fields are present. Use `chart_hint: null` when there is no chart
recommendation. The table always uses `columns` to order cells.

An example result for “How many orders are open in each region?”

```json
{
  "columns": ["region", "open_orders"],
  "rows": [
    {"region": "North", "open_orders": 42},
    {"region": "South", "open_orders": 27}
  ],
  "truncated": false,
  "chart_hint": {
    "type": "bar",
    "label_column": "region",
    "value_column": "open_orders"
  }
}
```

### Visual service (`:8001`)

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Health response |
| `POST /visual/ingest` | Render and index PDF pages |
| `POST /visual/search` | Retrieve authorized visual pages |
| `POST /visual/ask` | Answer from retrieved page images |
| `DELETE /visual/document/{document_id}` | Delete a visual document |

The visual service writes page images to its configured storage directory.
Compose shares the upload volume with the backend to support authorized
page-image previews.

## Configuration

| Variable | Typical local value | Purpose |
| --- | --- | --- |
| `QDRANT_URL` | `http://localhost:6333` | Qdrant service URL |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama service URL |
| `CHUNKING_STRATEGY` | `structure` | `structure` for section/table-aware children, `sliding` for baseline windows |
| `PARENT_CONTEXT_ENABLED` | `false` | Pass authorized parent text as interpretation context during generation |
| `CONTEXTUALIZATION_MODEL` | `llama3.2:3b` | Local model used to generate one retrieval context line per chunk |
| `CONTEXTUAL_RETRIEVAL_ENABLED` | `false` | Generate and index contextual retrieval text during ingestion |
| `SQL_MODEL` | `qwen2.5-coder:7b` | Ollama model for NL-to-SQL generation (`qwen2.5-coder:3b` recommended on 6 GB GPU) |
| `SQL_MAX_ROWS` | `1000` | Maximum PostgreSQL query rows before the 100-row API response cap |
| `SQL_FEW_SHOT_EXAMPLES` | `{}` | Optional JSON map of per-data-source few-shot SQL examples |
| `SQL_SOURCE_ALLOWED_HOSTS` | empty | Optional comma-separated host allowlist for external PostgreSQL sources |
| `SQL_SOURCE_REQUIRE_TLS` | `false` | Require `sslmode=verify-full` for external PostgreSQL connections |
| `QDRANT_TIMEOUT` / `QDRANT_WRITE_TIMEOUT` | `5` / `60` | Qdrant read and upsert timeout budgets in seconds |
| `PDF_SCANNED_PAGE_RATIO_THRESHOLD` | `0.30` | Scanned-page ratio above which PDFs forward unresolved pages to visual indexing |
| `BACKEND_URL` | `http://localhost:5000` | Progress callback target |
| `VISUAL_SERVICE_URL` | `http://localhost:8001` | Optional visual-service URL |
| `AI_SERVICE_API_KEY` | private shared value | Authenticates backend-to-AI and text-to-visual requests (`>= 32` chars) |
| `RAG_MIN_RERANKER_SCORE` | `6.62` | Minimum cross-encoder score from labeled question calibration |
| `RAG_MIN_RERANKER_MARGIN` | `0.19` | Minimum top-two score gap from labeled question calibration |
| `VISUAL_INGEST_MIN_TIMEOUT` | `120` | Minimum timeout floor in seconds for visual ingestion |
| `VISUAL_INGEST_SECONDS_PER_PAGE` | `10` | Seconds budgeted per PDF page for visual indexing |
| `VISUAL_INGEST_TIMEOUT` | `600` | Maximum visual-ingestion request timeout in seconds |
| `VISUAL_ASK_TIMEOUT` | `1800` | Visual-answer timeout, including initial model load |
| `COLPALI_MODEL` | `vidore/colpali-v1.2` | Visual embedding model |
| `VISUAL_DEVICE` | `auto` | `auto`, `cuda`, or `cpu`; CPU uses FP32 model inference |
| `QWEN_MODEL` | `Qwen/Qwen2-VL-2B-Instruct` | Visual QA model |
| `VISUAL_STORAGE` | `uploads/visual` | Rendered visual page storage |
| `RENDER_DPI` | `150` | PDF rendering resolution |

Text answers require reranker score `6.62` or higher, a top-two score gap of
`0.19` or higher, and evidence that passes the exact-quote citation check.
Low retrieval confidence or an unsupported draft permits one rewritten-query
retry. The pipeline returns the unable-to-answer response if the retry remains
low-confidence or lacks verified support. Thresholds were calibrated on the
11-question synthetic demo set; see the [calibration report](../apps/ai-service/benchmarks/confidence/README.md).

In Compose, service-to-service URLs use the Compose service names rather than
`localhost`. See the [deployment handbook](10_Deployment_Handbook.md) for
complete startup commands.

### CPU and text-only fallback

The visual service supports CPU inference with `VISUAL_DEVICE=cpu`. For a
CPU-only Python installation, install the CPU build of PyTorch before the
visual requirements, set that variable, and run the service with
`uvicorn main:app --host 0.0.0.0 --port 8001` from
`apps/ai-service-visual`. CPU inference uses FP32 and can be substantially
slower and more memory intensive than the CUDA path. The default Compose image
installs CUDA PyTorch and reserves an NVIDIA device; use a CPU-built local
service when no NVIDIA runtime is available.

The backend also runs text retrieval when visual pages are available. If the
visual service fails and authorized text passages exist, the `/ask` response
falls back to those passages. This text-only path depends on extracted text;
it cannot answer content present only in page images.

## Run the text service locally

Install Python 3.11 and start PostgreSQL (for the backend), Qdrant, and Ollama
locally. Pull the configured Ollama model. Then, from PowerShell:

```powershell
Set-Location .\apps\ai-service
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
$env:QDRANT_URL = "http://localhost:6333"
$env:OLLAMA_URL = "http://localhost:11434"
$env:BACKEND_URL = "http://localhost:5000"
$env:VISUAL_SERVICE_URL = "http://localhost:8001"
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

The visual service is optional for text-document use. Its separate Python
dependencies, model weights, memory requirements, and hardware support should
be considered before enabling scanned-page processing.

## Tests

From `apps/ai-service` with dependencies installed:

```powershell
python -m pytest tests -q
```

Tests are in `tests/`. Some exercise unit-level behavior, while integration
tests may require Qdrant, Ollama, models, or other runtime configuration. Run
the relevant tests with their required services available; do not interpret a
service connection failure as a passing test.

## Current limitations

- Supported text upload formats are PDF, DOCX, XLSX, CSV, and TXT. PPTX is
  not supported.
- OCR and visual indexing are resource-intensive and may not finish within the
  timeout on large scanned files. The visual timeout scales with PDF page count
  up to `VISUAL_INGEST_TIMEOUT`. The backend allows 15 minutes for the full ingest.
- AI responses can be incomplete or incorrect. Citations should be checked
  against their source documents.
- Retrieval and answer quality are guarded against the fixed Phase 1 demo
  corpus (`evaluate.py`, `question_set.json`, `question_set_versions.json`),
  but broader real-world domain benchmarks and head-to-head comparisons remain
  future work.
- Qdrant and model services are configured for local development, not
  high-availability deployment.
