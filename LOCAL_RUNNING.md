# Run EKIP locally on Windows

Use this guide for native PowerShell development. For containers and deployment,
see the [Compose and operations guide](docs/10_Deployment_Handbook.md).

## Prerequisites

Install Node.js 22 and npm, Python 3.11, PostgreSQL, Qdrant, and Ollama.
The optional visual service requires a supported NVIDIA GPU and CUDA PyTorch.
Open each application terminal at the repository root before running its
commands.

## Start the data services

1. Start your installed PostgreSQL service. Use
   `Get-Service *postgres*` to find its service name. Create the `ekip` database
   once through your PostgreSQL client. Match its credentials and port in
   `apps/backend/.env`.
2. Start your existing Qdrant instance. For a native binary, open PowerShell in
   the working directory you use for its configuration and stored data, then
   run `.\qdrant.exe`. Check its collections at
   `http://127.0.0.1:6333/collections`.
3. Start Ollama with `ollama serve` and pull `qwen3.5:4b`, `llama3.2:3b`
   (fallback), and `qwen2.5-coder:7b` in a second terminal.

## Configure each application

Copy each required `.env.example` to `.env` in its application directory.
Keep existing values when upgrading. Use the [Quickstart](README.md#quickstart)
to generate private secrets. The backend and both AI services use the same
`AI_SERVICE_API_KEY`. Save the backend's `TOKEN_ENCRYPTION_KEY` with your
backups so that restored data source and Drive credentials can be decrypted.

| App | Settings to verify |
| --- | --- |
| Backend | `DATABASE_URL`, `JWT_SECRET`, `AI_SERVICE_API_KEY`, `TOKEN_ENCRYPTION_KEY`, `FRONTEND_ORIGINS` |
| Frontend | `VITE_API_URL=http://localhost:5000` |
| Text AI | `AI_SERVICE_API_KEY`, `BACKEND_URL`, `QDRANT_URL`, `OLLAMA_URL`, `LLM_MODEL`, `LLM_FALLBACK_MODEL`, `LLM_KEEP_ALIVE`, `LLM_THINKING` |
| Optional visual AI | `AI_SERVICE_API_KEY`, `BACKEND_URL`, `QDRANT_URL`, `VISUAL_STORAGE` |

## Run the applications

**Backend**

Use one path style per terminal. The `--prefix` path below is relative to the
repository root; do not run it after changing into `apps/backend`.

```powershell
Set-Location .\apps\backend
npm ci
npm exec --offline -- prisma generate
npm exec --offline -- prisma migrate deploy
npm run dev
```

Alternatively, stay at the repository root and run:

```powershell
npm --prefix apps/backend ci
npm --prefix apps/backend exec --offline -- prisma generate
npm --prefix apps/backend exec --offline -- prisma migrate deploy
npm --prefix apps/backend run dev
```

**Text AI**

```powershell
Set-Location .\apps\ai-service
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

For an existing installation with legacy Qdrant vectors, pause ingestion and
run the following command once from the AI service folder before serving Ask.
The command copies published chunks into the separate hybrid collection and
keeps old vectors. Set QDRANT_URL in the shell if using a nonlocal server.

~~~powershell
.\.venv\Scripts\python.exe -m embeddings.migrate_hybrid
~~~

Reindex original files in Documents to apply the new PDF layout extraction
and table chunking. New uploads use these settings automatically. The service
warms the CPU models and Ollama at startup. First use needs access to the model
and tokenizer downloads unless the files are already cached.

**Frontend**

```powershell
Set-Location .\apps\frontend
npm ci
npm run dev
```

Open <http://localhost:5173/signup> to create an organization and its Owner.
For a disposable demo environment, the backend also supports
`node src/prisma/seed.js` with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`.

**Optional visual AI**

```powershell
Set-Location .\apps\ai-service-visual
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch==2.6.0 torchvision==0.21.0 --index-url https://download.pytorch.org/whl/cu124
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8001
```

Set `VISUAL_SERVICE_URL=http://localhost:8001` in the text service and point
the visual `VISUAL_STORAGE` at the backend's `UPLOAD_STORAGE_DIR/visual`.
Set `HF_HOME` if the default model cache lacks space. The models load on
demand. Limited GPU memory may require freeing the loaded Ollama model before
a visual test. Use the [visual benchmark guide](apps/ai-service-visual/benchmarks/README.md)
for a separate retrieval comparison.

## Verify the setup

```powershell
Invoke-RestMethod http://127.0.0.1:5000/health
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:6333/collections
```

Upload a synthetic TXT or CSV file, wait for **Indexed** in **Documents**, and ask a
question about it. Open the citation to verify the text. For visual smoke
testing, repeat the check with a sample image-only PDF and open the cited
page. For the complete synthetic-data walkthrough covering uploads, roles,
connectors, assistants, SQL, and expected results, see the
[manual workflow testing guide](docs/Workflow_Testing_Guide.md).

If Qdrant refuses the connection, verify the original instance is running
and listening on 6333. If Prisma reports a missing column, run
`npm exec --offline -- prisma migrate status` from the backend and check the
database and schema before applying pending migrations. For AI service
authentication errors, verify the same service key is configured on both sides.

## Reset a disposable local database

From the repository root, `.\reset_db.bat` loads the backend database URL and
lets Prisma prompt before resetting the local `ekip` database's `public`
schema and replaying the migrations. This permanently erases data in that
schema. Check the printed PostgreSQL target before confirming. Uploaded
files and Qdrant collections remain after a database reset. For an empty
end-to-end setup, use a separate Compose project or disposable data services
with their own storage.

## Tests

Run frontend and backend checks from the repository root:

```powershell
npm --prefix apps/backend run lint
npm --prefix apps/backend test
npm --prefix apps/frontend run lint
npm --prefix apps/frontend test
npm --prefix apps/frontend run build
```

Run text AI tests from `apps/ai-service` after installing `pytest` and
`pytest-asyncio` in its virtual environment. The visual tests use
`apps/ai-service-visual/requirements-test.txt` with CPU PyTorch in a separate
test environment.

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q --tb=short
```

Use disposable PostgreSQL databases for the integration DSNs documented in
[CI](.github/workflows/ci.yml) and [NL-to-SQL CI](.github/workflows/nl-to-sql-ci.yml).
Run the RAG and versioned fixture gates using the
[evaluation guide](baseline/README.md). Historical manual examples are in
[the benchmark archive](apps/ai-service/benchmarks/manual/README.md).
