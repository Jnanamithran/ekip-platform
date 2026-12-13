# Running EKIP Fully Locally (No Docker)

This guide runs every part of EKIP on your Windows machine without Docker:
frontend, backend, text AI service, optional visual AI service, PostgreSQL, Qdrant, and Ollama.

Start each terminal in the repository root unless a step changes directories.

## 0. Quick start (offline / already installed)

Use this if dependencies are already installed and you have no network. Open **one terminal per service** and run only these commands.

### Terminal 1 — PostgreSQL (if not already running as a service)
```powershell
net start postgresql-x64-18
```

### Terminal 2 — Qdrant
```powershell
cd "$env:USERPROFILE\Desktop"
.\qdrant.exe
```

### Terminal 3 — Ollama
```powershell
ollama serve
```
*(Models `llama3.2:3b` and `qwen2.5-coder:7b` must already be pulled; no network available.)*

### Terminal 4 — Backend
```powershell
Set-Location .\apps\backend
npm run dev
```

### Terminal 5 — Text AI service
```powershell
Set-Location .\apps\ai-service
.\.venv\Scripts\activate
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

### Terminal 6 — Frontend
```powershell
Set-Location .\apps\frontend
npm run dev
```

### Terminal 7 — Optional visual AI service (GPU required)
```powershell
Set-Location .\apps\ai-service-visual
.\.venv\Scripts\activate
python -m uvicorn main:app --host 0.0.0.0 --port 8001
```

Then open `http://localhost:5173`.

---

## 1. Prerequisites

Install these once:

- **Node.js 20.19+ on the 20.x line or 22.12+** and npm
- **Python 3.11** and pip
- **PostgreSQL 16** (running locally on `:5432`)
- **Qdrant** binary (runs on `:6333`)
- **Ollama** (runs on `:11434`) with models `llama3.2:3b` (document answers) and `qwen2.5-coder:7b` (SQL generation)
- Optional for visual service: NVIDIA GPU + CUDA + torch

## 2. Environment files

Generate separate random values for `JWT_SECRET` and `AI_SERVICE_API_KEY`
with the [PowerShell example](README.md#quickstart). Use those values in the
service-specific files below.

### Backend `apps/backend/.env`

```powershell
Copy-Item apps\backend\.env.example apps\backend\.env
```

Edit `apps/backend/.env` and set at least:

```dotenv
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ekip?schema=public
JWT_SECRET=change-this-to-a-long-random-string-minimum-32-chars
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_API_KEY=generate-a-random-shared-service-key
QDRANT_URL=http://localhost:6333
FRONTEND_ORIGINS=http://localhost:5173
PORT=5000
```

Use the same `AI_SERVICE_API_KEY` value in the AI service env.

### Text AI service `apps/ai-service/.env`

```powershell
Copy-Item apps\ai-service\.env.example apps\ai-service\.env
```

Edit it:

```dotenv
AI_SERVICE_API_KEY=generate-a-random-shared-service-key
QDRANT_URL=http://localhost:6333
OLLAMA_URL=http://localhost:11434
BACKEND_URL=http://localhost:5000
VISUAL_SERVICE_URL=http://localhost:8001
VISUAL_ASK_TIMEOUT=1800
```

### Frontend `apps/frontend/.env`

```powershell
Copy-Item apps\frontend\.env.example apps\frontend\.env
```

```dotenv
VITE_API_URL=http://localhost:5000
```

### Optional visual AI service `apps/ai-service-visual/.env`

If you run the visual service, create its env file with at least:

```dotenv
AI_SERVICE_API_KEY=generate-a-random-shared-service-key
QDRANT_URL=http://localhost:6333
VISUAL_STORAGE=C:/path/to/ekip-platform/apps/backend/uploads/visual
COLPALI_MODEL=vidore/colpali-v1.2
QWEN_MODEL=Qwen/Qwen2-VL-2B-Instruct
HF_HOME=C:/path/to/hugging-face-cache
```

Replace the example paths with your local paths. The backend serves page
images from `UPLOAD_STORAGE_DIR/visual/...`, so point `VISUAL_STORAGE` to the
same directory.

## 3. PostgreSQL

Create the database (example uses default `postgres` user):

```powershell
psql -U postgres -c "CREATE DATABASE ekip;"
```

If you use a different user/password, update `DATABASE_URL` in `apps/backend/.env`.

## 4. Qdrant

Run Qdrant locally. If you have the binary:

```powershell
cd "$env:USERPROFILE\Desktop"
.\qdrant.exe
```

Qdrant listens on `http://localhost:6333`.  
Data is stored in a `storage` folder next to `qdrant.exe`.

To reset Qdrant later:

```powershell
Get-Process qdrant | Stop-Process -Force
Remove-Item -Recurse -Force "$env:USERPROFILE\Desktop\storage"
Start-Process -FilePath "$env:USERPROFILE\Desktop\qdrant.exe" -WorkingDirectory "$env:USERPROFILE\Desktop"
```

## 5. Ollama

Keep Ollama running in its own terminal.

```powershell
ollama serve
```

Use another terminal to download the model.

```powershell
ollama pull llama3.2:3b
ollama pull qwen2.5-coder:7b
```

## 6. Backend (Express + Prisma)

```powershell
Set-Location .\apps\backend
npm ci
npx prisma migrate deploy --schema src/prisma/schema.prisma
npm run dev
```

- Backend runs at `http://localhost:5000`.
- Create the first Owner account through signup. To seed a demo account instead,
  set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env` and run
  `node src/prisma/seed.js` from `apps/backend`.

## 7. Text AI service (FastAPI)

```powershell
Set-Location .\apps\ai-service
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

The service auto-loads `.env` now, so manual loading is no longer required.

Start the service:

```powershell
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

Text AI service runs at `http://localhost:8000`.

## 8. Frontend (React + Vite)

```powershell
Set-Location .\apps\frontend
npm ci
npm run dev
```

Frontend runs at `http://localhost:5173`.

## 9. Optional visual AI service (ColPali + Qwen2-VL)

Requires a CUDA-capable GPU. Install torch first:

```powershell
Set-Location .\apps\ai-service-visual
python -m venv .venv
.\.venv\Scripts\activate
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
pip install -r requirements.txt
```

Load env and start (service auto-loads `.env` now):

```powershell
python -m uvicorn main:app --host 0.0.0.0 --port 8001
```

Visual service runs at `http://localhost:8001`.

The visual models load lazily, so starting Uvicorn alone does not load ColPali
or Qwen2-VL. Only scanned/image-only PDFs are sent to visual ingestion, and a
question calls visual Q&A only when the caller's RBAC scope includes indexed
visual pages. ColPali loads for visual ingestion/retrieval; Qwen2-VL loads only
when visual pages were retrieved. On a 6-GB GPU, the service releases ColPali
before loading Qwen2-VL and releases Qwen2-VL after answering. Ollama also uses
GPU memory; stop its loaded model while testing the visual pipeline on a 6-GB
GPU to avoid competing allocations.

Set `HF_HOME` in `apps/ai-service-visual/.env` to a drive with sufficient
free space. Hugging Face reads this setting at process startup; setting it
temporarily in PowerShell does not persist across new terminals. Once model
weights are cached, later requests load them from disk rather than downloading
them again. This service unloads models after inference to fit the available
GPU memory, so loading weights into GPU memory may still take time per request.

## 10. Recommended startup order

1. PostgreSQL
2. Qdrant
3. Ollama
4. Backend
5. Text AI service
6. Frontend
7. Optional visual AI service

## 11. Verification

After all services are running:

1. Open `http://localhost:5173`
2. Sign up or log in with the demo account you seeded
3. Upload a PDF, DOCX, XLSX, or TXT document
4. Wait for indexing to finish
5. Ask a question on the search page
6. Confirm cited answers are returned

Health checks:

```powershell
curl.exe -s http://localhost:5000/health
curl.exe -s http://localhost:8000/health
curl.exe -s http://localhost:6333/collections
```

## 12. Local reset commands

Database, uploaded-file, and Qdrant resets are separate destructive actions.
Use only the reset procedure for the data you intend to remove. The PostgreSQL
reset procedure below does not clear uploaded files or Qdrant indexes.

## 14. Delete and restart Qdrant (local)

### Stop Qdrant

```powershell
Get-Process qdrant | Stop-Process -Force
```

### Delete Qdrant data

Qdrant stores data in the `storage` folder next to `qdrant.exe` (in this setup: Desktop).

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\Desktop\storage"
```

If you used a custom storage path, delete that folder instead.

### Start Qdrant again

```powershell
Start-Process -FilePath "$env:USERPROFILE\Desktop\qdrant.exe" -WorkingDirectory "$env:USERPROFILE\Desktop"
```

### Verify it is empty

```powershell
curl.exe -s http://localhost:6333/collections
```

Expected:

```json
{"result":{"collections":[]},"status":"ok","time":...}
```

### Recreate collections (optional)

Collections are created automatically on first document upload. To create the text collection immediately:

```powershell
curl.exe -X PUT http://localhost:6333/collections/ekip_documents -H "Content-Type: application/json" -d '{"vectors":{"size":384,"distance":"Cosine"}}'
```

The visual service creates its MaxSim collection and access indexes at ingest.
Use **Re-index** on previously indexed visual documents to move them to MaxSim.

---

## 15. Reset the local PostgreSQL database

The repository-root `reset_db.bat` script prompts before dropping and
recreating only the `ekip` database, then applies Prisma migrations. It does
not delete the PostgreSQL data directory, other databases, uploaded files, or
Qdrant indexes. This permanently removes all records in `ekip`; back up any
data you need first.

From PowerShell at the repository root:

```powershell
.\reset_db.bat
```

The script expects `psql` to be on `PATH` and uses `PGHOST`, `PGPORT`, and
`PGUSER` when set; otherwise it connects to `localhost:5432` as `postgres`.
If PostgreSQL requires a password, enter it when prompted. To create demo
seed data after the migrations:

```powershell
Set-Location .\apps\backend
node src/prisma/seed.js
```

### Verify PostgreSQL

```powershell
psql -U postgres -d ekip -c "\dt"
```

You should see the EKIP tables (User, Organization, Document, etc.).

### Restart dependent services

After resetting Qdrant or PostgreSQL, restart the services that use them:

```powershell
# Backend
Set-Location .\apps\backend
npm run dev

# Text AI service
Set-Location .\apps\ai-service
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

---

## 16. Troubleshooting

- **Backend cannot reach AI service**: check `AI_SERVICE_URL` and `AI_SERVICE_API_KEY` match in both `.env` files.
- **AI service returns 503 on internal calls**: `AI_SERVICE_API_KEY` is missing or shorter than 32 characters in the AI service env.
- **Qdrant connection refused**: ensure `qdrant.exe` is running on port `6333`.
- **Ollama errors**: ensure `ollama serve` is running and both `llama3.2:3b` and `qwen2.5-coder:7b` are pulled.
- **Prisma migration errors**: verify PostgreSQL is running and `DATABASE_URL` is correct.
- **Frontend cannot reach backend**: verify `VITE_API_URL` and backend `FRONTEND_ORIGINS`.

---

## Tests

Run the same text AI unit tests as CI from the repository root. This selection
uses mocked services. Other scripts in the test directory need live services or
local fixtures.

```powershell
Push-Location .\apps\ai-service
.\.venv\Scripts\python.exe -m pip install pytest pytest-asyncio
$unitTests = @(
    'tests/test_ask_endpoint.py'
    'tests/test_citation_extractor.py'
    'tests/test_ingest_endpoint.py'
    'tests/test_pdf_parser_ocr.py'
    'tests/test_retrieval.py'
    'tests/test_qdrant_retry.py'
    'tests/test_schema_prompt.py'
    'tests/test_sql_prompt.py'
    'tests/test_sql_validation.py'
    'tests/test_tenant_sql.py'
)
.\.venv\Scripts\python.exe -m pytest @unitTests -q
Pop-Location
```

Run the optional visual tests after installing the visual service dependencies.

```powershell
Push-Location .\apps\ai-service-visual
.\.venv\Scripts\python.exe -m pip install pytest pytest-asyncio
.\.venv\Scripts\python.exe -m pytest -q
Pop-Location
```

See the [CI workflow](.github/workflows/ci.yml) for the PostgreSQL integration
test setup.

### Visual ingest smoke check

Start the visual service, upload a sample image-only PDF from **Documents**,
and verify that indexing finishes. Ask a question in **Search** and open the
cited page.
