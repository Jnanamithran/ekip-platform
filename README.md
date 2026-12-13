<h1 align="center">EKIP</h1>

<p align="center"><strong>Ask your company documents. Get answers with sources.</strong></p>

<p align="center">
  <a href="https://github.com/Jnanamithran/ekip-platform/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Jnanamithran/ekip-platform/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-2563eb"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

**Enterprise Knowledge Intelligence Platform** is a local-first workspace for document search and question answering. Upload team files, ask a question in plain language, and open the cited source to verify the answer. EKIP applies workspace, department, and role permissions when deciding which documents a signed-in user can access.

> **Project status** · Development prototype for local evaluation with sample data.

## What you can do

| Feature | What it does |
| --- | --- |
| **Document Q&A** | Index PDF, DOCX, XLSX, and TXT files. Ask questions using a locally hosted model and follow citations back to the source. |
| **Natural-language SQL** | Ask questions about a connected PostgreSQL source, inspect the read-only SQL and results, and export results as CSV. |
| **Workspace administration** | Manage users, departments, and custom organization-wide or department-scoped roles. |
| **Google Drive import** | Bring supported files into EKIP with Google OAuth. Imported copies use the access rules you assign in EKIP. |
| **Scanned PDFs** | Add the optional visual service to index scanned pages and answer questions about them. |

Set up OAuth before importing from Drive. [Google Drive integration guide](docs/06_Backend_Handbook.md#google-drive-apis)

## Quickstart

Use **Docker Compose v2**. On Windows, run Docker Desktop with the Linux/WSL 2 engine. The first run needs internet access and room for container images, Python packages, and model files.

```sh
git clone https://github.com/Jnanamithran/ekip-platform.git
cd ekip-platform
```

From the repository root, generate five private values for the root `.env` file. You can also use `.env.example` as a template.

<details open>
<summary>PowerShell</summary>

```powershell
if (-not (Test-Path .env)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $jwtSecret = [Convert]::ToBase64String($bytes)
    $rng.GetBytes($bytes)
    $aiServiceKey = [Convert]::ToBase64String($bytes)
    $rng.GetBytes($bytes)
    $postgresPassword = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $rng.GetBytes($bytes)
    $tokenEncryptionKey = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $rng.GetBytes($bytes)
    $oauthStateSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $rng.Dispose()
    Set-Content -Path .env -Encoding ASCII -Value @(
        "JWT_SECRET=$jwtSecret"
        "AI_SERVICE_API_KEY=$aiServiceKey"
        "POSTGRES_PASSWORD=$postgresPassword"
        "TOKEN_ENCRYPTION_KEY=$tokenEncryptionKey"
        "OAUTH_STATE_SECRET=$oauthStateSecret"
    )
}
```

</details>

<details>
<summary>Bash with OpenSSL</summary>

```bash
if [ ! -e .env ]; then
    jwt_secret=$(openssl rand -hex 32) &&
    ai_service_key=$(openssl rand -hex 32) &&
    postgres_password=$(openssl rand -hex 32) &&
    token_encryption_key=$(openssl rand -hex 32) &&
    oauth_state_secret=$(openssl rand -hex 32) &&
    (umask 077; printf 'JWT_SECRET=%s\nAI_SERVICE_API_KEY=%s\nPOSTGRES_PASSWORD=%s\nTOKEN_ENCRYPTION_KEY=%s\nOAUTH_STATE_SECRET=%s\n' \
        "$jwt_secret" "$ai_service_key" "$postgres_password" "$token_encryption_key" "$oauth_state_secret" > .env)
fi
```

</details>

Keep `.env` local. For an existing setup, add any missing values from `.env.example`. Keep your existing `TOKEN_ENCRYPTION_KEY` to preserve access to saved credentials. If you already have a Compose database volume, use the password configured for that database. To change it, update the PostgreSQL role password before restarting with the new value.

Start the frontend and text AI service along with their dependencies. The backend applies the database migrations at startup.

```sh
docker compose up --build -d frontend ai-service
docker compose --profile ai ps
docker compose --profile ai exec ollama ollama pull llama3.2:3b
docker compose --profile ai exec ollama ollama pull qwen2.5-coder:7b
```

Open **[http://localhost:5173](http://localhost:5173)** when the services are ready. The first upload and search may download the embedding and reranking models.

- **Without Docker** · Follow the [local Windows setup](LOCAL_RUNNING.md).
- **With scanned-page support** · On a host with Docker NVIDIA GPU support, add `ai-service-visual` to the `up` command. See the [deployment handbook](docs/10_Deployment_Handbook.md#gpu-limitation-and-text-only-development).
- **Local development ports** · PostgreSQL, Qdrant, and Ollama are internal by default. For loopback access from host tools, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile ai up -d`.
- **To stop** · Run `docker compose --profile ai down` to stop the services and keep the stored data.

## Try it

1. **Sign up** to create a workspace, a default department, and its first Owner account.
2. **Upload a sample file** in **Documents**. Try a TXT file containing “The library is open Monday through Friday from 9 a.m. to 5 p.m.”
3. **Ask a question** in **Search** once indexing finishes. Try “When is the library open?”
4. **Open the citation** to check the source. PDF page previews are available when the original PDF is still available.

## Architecture

```mermaid
flowchart LR
    Web["React + Vite<br/>Web app"] --> API["Express + Prisma<br/>Backend API"]
    API --> DB["PostgreSQL"]
    API --> AI["FastAPI<br/>Text AI service"]
    AI --> Vectors["Qdrant"]
    AI --> Models["Ollama"]
    AI -.-> Visual["ColPali + Qwen2-VL<br/>Optional visual service"]
    Visual --> Vectors
```

| Path | Role | Local port |
| --- | --- | ---: |
| [`apps/frontend`](apps/frontend/) | Workspace UI | 5173 |
| [`apps/backend`](apps/backend/) | Authentication, access control, and document APIs | 5000 |
| [`apps/ai-service`](apps/ai-service/) | Ingestion, retrieval, generation, and citations | 8000 |
| [`apps/ai-service-visual`](apps/ai-service-visual/) | Optional scanned-page embeddings and Q&A | 8001 |

Explore the AI service's experimental PostgreSQL text-to-SQL pipeline in the [model benchmark](apps/ai-service/benchmarks/text_to_sql/README.md).

## Checks

Run these commands from the repository root with Node.js 20.19+ on the 20.x line or Node.js 22.12+.

```sh
npm --prefix apps/frontend ci
npm --prefix apps/frontend run lint
npm --prefix apps/frontend run build
npm --prefix apps/backend ci
npm --prefix apps/backend test
```

The [local test guide](LOCAL_RUNNING.md#tests) has commands for Python unit tests and the visual service. The [CI workflow](.github/workflows/ci.yml) also runs PostgreSQL integration tests.

## Documentation

| Start here | Covers |
| --- | --- |
| [Local setup](LOCAL_RUNNING.md) · [Deployment](docs/10_Deployment_Handbook.md) | Services, configuration, and troubleshooting |
| [Project handbook](docs/01_Project_Handbook.md) · [Architecture](docs/05_System_Architecture.md) | Project goals and system design |
| [Backend](docs/06_Backend_Handbook.md) · [AI](docs/08_AI_Handbook.md) | APIs, Google Drive setup, and document processing |
| [Roadmap](docs/11_Project_Roadmap.md) · [Project progress](PROJECT_PROGRESS.md) | Planned work and implementation history |
| [Contributing](CONTRIBUTING.md) | Development checks and pull requests |

## License

EKIP is licensed under the [MIT License](LICENSE).
