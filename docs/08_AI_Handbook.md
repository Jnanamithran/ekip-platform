# AI Handbook

This handbook covers the text AI service (`apps/ai-service`, port 8000) and
the optional visual service (`apps/ai-service-visual`, port 8001). Both use
Qdrant. Text generation uses local Ollama by default; workspace policy can
allow other configured providers. Visual question answering uses the visual
service's model stack.

## Services and models

| Service/model | Purpose |
| --- | --- |
| FastAPI text service | Parsing, indexing, retrieval, reranking, answer generation, comparison, routing, NL-to-SQL |
| `all-MiniLM-L6-v2` | 384-dimensional text embeddings |
| `cross-encoder/ms-marco-MiniLM-L-6-v2` | Passage reranking |
| Ollama `qwen3.5:4b` | Default document answer and query interpretation model |
| Ollama `llama3.2:3b` | Missing-model fallback and optional contextualization model |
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
Uploads submitted for review stay out of search until approval. An authorized
reviewer other than the uploader must approve the draft.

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

The text service accepts PDF, DOCX, XLSX, CSV, TXT, PPTX, and Markdown. PPTX citations identify the original slide number. Markdown citations identify the section start line. The detector checks file
type signatures in addition to the filename extension (`%PDF` for PDF, `PK\x03\x04`
for DOCX/XLSX). Parsers extract page, table, or sheet-row content (with delimiter
sniffing for CSV and `sheet_name` / `cell_range` locations for XLSX and CSV).
PDF parsing removes recurring text blocks at the outer 8% margins after
normalizing digits. A block must recur on at least two pages and at least 40%
of the document. Pages with fewer than 50 extracted characters can use CPU
OCR. Only unresolved sparse pages with visible content go to visual indexing.
PDF text and tables carry normalized coordinates for region highlighting.

The default structure strategy splits prose at about 420 tokens with about
60 tokens of overlap using the cl100k tokenizer. Sections and pages stay
separate. Markdown tables split only between rows and repeat their headers.
Each dense and sparse input includes filename, version, section and page.
The source excerpt remains separate from the retrieval prefix.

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

Chunks are stored in the `ekip_documents_hybrid` Qdrant collection with citation
metadata and access-control payload fields.

PDF extraction omits nonpainting and fully transparent text. DOCX extraction respects hidden runs and their styles. XLSX extraction skips hidden sheets, rows, columns, and values with the hide-all number format. Ingestion reports these omissions and removes recognizable model-directed instructions while retaining normal document procedures. Re-index previously uploaded files to apply parser-level filtering to their stored chunks.

For scanned/image-based PDFs, the AI service sends only visual-routed page
numbers to `POST /visual/ingest`. The visual service indexes pages independently
and returns indexed and failed page numbers. Failures appear in the document
stage and response; text and OCR pages remain indexed when visual page handling
fails.

### Answering

1. The service checks the current PostgreSQL scope and parses version intent.
   A five-minute process cache holds up to 256 completed answers. A hit requires
   the same normalized question, principal, mode, version and authorized index
   snapshot, followed by a fresh access check.
2. For new questions, CPU BGE and FastEmbed BM25 run alongside authorization
   and version parsing. Qdrant applies access and version filters to both
   prefetches before fusing 40 candidates per branch with RRF.
3. Explicit requests select an integer version. Default queries select the latest
   authorized member of each family using upload time for unversioned copies.
   Comparisons retrieve up to three passages per version in parallel.
4. The CPU cross-encoder reranks up to 30 candidates. Weak or empty retrieval
   can trigger one search rewrite. When the model confidently corrects an
   obvious English typo, Ask returns and displays `interpreted_question`;
   names, identifiers, quoted values, and numbers are preserved. Uncertain
   wording is left unchanged. If no score reaches -6, ordinary Ask can relax
   the version filter within the authorized topic and label the fallback.
5. At most five passages enter the prompt. Only the strongest two can include
   nearby text. The best passages sit at the beginning and end. The 4096-token
   Ollama context reserves 512 output tokens. Qwen thinking is enabled only
   when the selected evidence spans multiple versions in a comparison.
6. Ask streams progress and visible answer text. The backend checks the
   current principal and document revisions before releasing text and before
   writing history. The final citations event carries the saved answer.
   JSON clients can still use the same endpoint.
7. Source tags resolve to the packed passages. Untagged answers use sentence
   overlap of at least 30% to select fallback citations. The answer checks
   numeric values, currency amounts, percentages, and common written dates
   against the text excerpts cited by each sentence. The citation warning
   lists sentences whose values could not be matched and stays with the answer
   in history. This checks literal values. Confirm that the surrounding context
   supports the claim before relying on the answer.

Ask handles questions about its search-settings controls as product help rather
than searching workspace documents. Organization role-list questions use the
same permission and department scope as the roles endpoint; users without a
role-list permission receive a denial without querying role names.

Users can also ask which indexed documents they can access. The answer lists
only currently readable documents, is capped at 100 entries, and does not
reveal restricted files. A user's `documents:upload` grant permits document
upload; it does not grant access to role or user administration, which has
separate permissions.

When Ask confidently corrects an obvious English typo, it shows the
interpreted question with the answer. It preserves names, identifiers, quoted
values and numbers; uncertain wording is left unchanged.

Run the edition fixture with `python evaluate.py --fixture question_set_versions.json --variants hybrid-rerank`.
The pull-request gate checks exact source editions for agreement,
supersession and contradiction, plus citation coverage for conflicts.

### Permission Simulator

Open **Permission Simulator** with `documents:search` and either `permissions:simulate_users` or `permissions:simulate_roles`. User mode uses the selected account's effective departments and role. Role mode uses the selected department or, for Owner, the current workspace. The available modes follow your assigned simulator permissions.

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
Filename matches can boost relevant passages, but do not narrow retrieval;
fallback searches keep the same authorized document scope.

Deletion removes the PostgreSQL record and queues cleanup in the same
transaction. Cleanup covers all three Qdrant collections, rendered pages,
and active, staged and retired source files. HTTP `202` means physical
cleanup or ACL synchronization is pending and will retry automatically.
Rendered-page responses disable browser caching so each preview checks
current access.

When the semantic cache in item 59 lands, invalidate affected entries on
these committed grant changes and deletions. Check current permissions and
document access versions on cache hits, including every context document.

### Search by publication date

Include an ISO date in a document question, such as ?What was the travel policy as of 2026-06-30??.
Search considers currently accessible, retained versions published by the end of that UTC date.
If a newer document superseded an older document by that date, search prefers the newer document.
A replacement that discarded its previous vectors cannot answer historical questions about that
previous copy. Unrecorded publication dates and scanned pages without searchable text also limit
historical coverage. Ask reports insufficient historical evidence when no answer is supported.

## Qdrant collections

| Collection | Content | Vectors per point |
| --- | --- | --- |
| `ekip_documents_hybrid` | Text chunks | 384-dimensional dense vector and sparse BM25 vector with IDF |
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
| `interpreted_question` | Optional corrected English question, returned only for a clear spelling or spacing correction. SQL identifiers, quoted values, and numbers are not silently changed. |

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
| `EMBEDDING_MODEL` / `EMBEDDING_VECTOR_SIZE` | `BAAI/bge-small-en-v1.5` / `384` | Dense encoder and collection dimensions |
| `RERANKER_MODEL` | `cross-encoder/ms-marco-MiniLM-L-6-v2` | CPU cross-encoder with one raw relevance score per query-passage pair |
| `RERANKER_REWRITE_SCORE` / `RERANKER_MIN_SCORE` | `-2.5` / `-6` | Raw score thresholds for rewriting a query and keeping passages in Ask |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama service URL |
| `LLM_MODEL` | `qwen3.5:4b` | Ollama model for document answers, route classification, and query rewriting |
| `LLM_FALLBACK_MODEL` | `llama3.2:3b` | Used when the configured model is missing |
| `LLM_KEEP_ALIVE` | `30m` | Keep the answer model loaded between requests to reduce repeat load time |
| `LLM_THINKING` | `false` | Enable Qwen's internal thinking mode when a task needs multi-step reasoning; direct document lookup is faster with it disabled |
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
| `VISUAL_INGEST_MIN_TIMEOUT` | `120` | Minimum timeout floor in seconds for visual ingestion |
| `VISUAL_INGEST_SECONDS_PER_PAGE` | `10` | Seconds budgeted per PDF page for visual indexing |
| `VISUAL_INGEST_TIMEOUT` | `600` | Maximum visual-ingestion request timeout in seconds |
| `VISUAL_ASK_TIMEOUT` | `45` | Maximum visual-answer wait before Ask returns its available result |
| `COLPALI_MODEL` | `vidore/colpali-v1.2` | Visual embedding model |
| `VISUAL_DEVICE` | `auto` | `auto`, `cuda`, or `cpu`; CPU uses FP32 model inference |
| `QWEN_MODEL` | `Qwen/Qwen2-VL-2B-Instruct` | Visual QA model |
| `VISUAL_STORAGE` | `uploads/visual` | Rendered visual page storage |
| `RENDER_DPI` | `150` | PDF rendering resolution |

For multilingual retrieval, the repository's [English and Malayalam benchmark](../apps/ai-service/benchmarks/multilingual/README.md)
tested `intfloat/multilingual-e5-small` with `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1`.
The supported multilingual E5 models apply `query: ` and `passage: ` to their
respective inputs by default. Override them with `EMBEDDING_QUERY_PREFIX` and
`EMBEDDING_PASSAGE_PREFIX` when another recipe requires it. Set and validate
both reranker thresholds on representative queries before serving a custom
model. When changing the dense encoder or its passage prefix, build and verify
a fresh index in separate Qdrant storage before switching traffic. Equal
vector dimensions alone do not make embeddings from different models compatible.
Changing the reranker alone leaves stored vectors usable.

The AI service logs one RAG timing record per request, with resolved version,
retrieved count, top reranker score, cache status, time to first visible token
and total service latency. Browser latency also includes backend authorization,
history persistence and transport.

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
