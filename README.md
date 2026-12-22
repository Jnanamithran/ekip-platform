<p align="center">
  <img src="apps/website/public/logo-full.png" alt="EKIP Logo" width="220">
</p>

<h1 align="center">EKIP</h1>

<p align="center"><strong>Self-hosted enterprise AI knowledge platform with permission-aware RAG, document intelligence, multi-tenancy, and local LLM inference.</strong></p>

<p align="center">
  <a href="https://github.com/Jnanamithran/ekip-platform/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Jnanamithran/ekip-platform/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-2563eb"></a>
  <a href="CHANGELOG.md"><img alt="Changelog" src="https://img.shields.io/badge/changelog-Keep%20a%20Changelog-0f766e"></a>
</p>

<p align="center">
  <a href="#why-ekip">Why EKIP?</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#self-hosting-for-a-company">Self-hosting</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

## Demo

<p align="center">
  <a href="https://raw.githubusercontent.com/Jnanamithran/ekip-platform/main/apps/website/public/demo.mp4">
    <img src="apps/website/public/poster.jpg" alt="Watch the EKIP product demo video" width="100%">
  </a>
</p>

<p align="center">
  <sub>Click the preview above to watch the full demo video (<code>demo.mp4</code>) · <a href="apps/website/public/demo.webm">WebM</a></sub>
</p>

<p align="center">
  <img src="apps/website/public/og-image.png" alt="EKIP Platform Overview" width="100%">
</p>

**Enterprise Knowledge Intelligence Platform (EKIP)** is an open-source, self-hosted knowledge platform for teams that want AI answers over internal documents and databases without sending data to third-party LLM APIs. Upload team files, ask a question in plain language, and open the cited source to verify the answer.

## Why EKIP?

Most RAG demos ignore enterprise access control and leak restricted chunks into the LLM prompt. EKIP is built around four core principles:

- **Permission-aware RAG** — Workspace, department, and role permissions are enforced before chunks ever reach the LLM, with a built-in **Permission Simulator** to verify eligibility without LLM calls.
- **100% local LLM inference** — Run on your own infrastructure with Ollama (no OpenAI API key required), plus optional visual support (`ColPali` + `Qwen2-VL`) for scanned PDFs.
- **Multi-tenant & audit-ready** — Organization-wide and department-scoped RBAC, SSO/SCIM setup, append-only audit logs, and shareable conversations with live viewer permission checks.
- **Verifiable answers** — Hybrid search (BM25 + Qdrant), reranking, claim verification, conflict-aware citations with PDF region highlights, and a **RAG Playground** for inspecting traces.

Deploy EKIP on a company server or cloud VM, then share the workspace’s HTTPS sign-in link with employees. See [self-hosting for a company](#self-hosting-for-a-company).

[Project demonstration and measured results](docs/project/README.md) |
[Phase 3 release report](docs/PHASE_3_RELEASE.md)

## What you can do

| Feature | What it does |
| --- | --- |
| **Document Q&A** | Upload PDF, DOCX, XLSX, CSV, TXT, PPTX, and Markdown files into durable indexing jobs with SHA-256 deduplication, clean version replacement, edition tracking, structure-aware chunking, claim verification, and conflict-aware citations with PDF region highlights. |
| **Natural-language SQL & unified router** | Ask plain-language questions against authorized external PostgreSQL sources with table, column, and row-level policies, read-only execution, charts, and CSV export, or let Ask automatically route across documents and SQL. |
| **Chat, prompts & comparison** | Manage saved conversation threads, edit and branch from past turns, share conversations with live viewer permission checks, reuse personal or workspace prompts in **Prompt Library**, compare two document editions side by side, and jump via the `Ctrl/Cmd+K` **Command Palette**. |
| **Workspace & RBAC administration** | Manage users, department document libraries, ranked organization-wide or department-scoped roles, query/retrieval analytics, knowledge gaps, evaluation feedback candidates, and an append-only audit log. |
| **RAG debugging & simulation** | Inspect retrieval/reranking traces and saved trace history in the **RAG Playground** and test document eligibility without LLM calls in the **Permission Simulator**. |
| **Source connectors** | Connect local folders, GitHub, Google Drive, Jira, Confluence, Notion, Slack, SharePoint, and Dropbox via **Source Connectors** with department and role access rules. |
| **Scanned PDFs** | Add the optional visual service (`ColPali` + `Qwen2-VL`) to index scanned pages and answer questions about retrieved page images. |

Set up OAuth before importing from Drive. [Google Drive integration guide](docs/06_Backend_Handbook.md#google-drive-apis)

## Self-hosting for a company

Company IT installs EKIP once. Employees open a shared sign-in URL, such as `https://ekip.company.example`, in their browsers. Ollama can run on the deployment host for local inference.

1. **Configure the company URL.** Before building the frontend, set `VITE_API_URL` to the browser-facing API URL, and set `FRONTEND_URL` and `FRONTEND_ORIGINS` to the company’s web app address. Put an HTTPS reverse proxy in front of the frontend and API. When the proxy runs on the same host, bind EKIP’s published ports to loopback. Keep the database, vector index, model server, and internal AI services private. [Production deployment checks](docs/10_Deployment_Handbook.md#production-deployment-checks)
2. **Start the stack.** Configure the required secrets and use Docker Compose to start the stack and apply database migrations. Install the required models on the inference host. [Docker Compose setup](docs/10_Deployment_Handbook.md#docker-compose-startup)
3. **Provision employees.** Create the organization’s first Owner account, then use **Admin Panel → Users** to create staff accounts and assign their departments and roles. Company IT can also configure SSO and SCIM provisioning. Share the sign-in URL after provisioning access. The company’s install guide can be linked from the EKIP website. [SSO and SCIM setup](docs/SSO_and_SCIM.md)

### Company pilot checklist

- [ ] Publish a versioned install bundle with the Compose files, environment template, and upgrade instructions.
- [ ] Verify a clean installation over HTTPS on the target host. For a company-only instance, restrict public organization signup after provisioning the Owner.
- [ ] Test owner and employee sign-in, document upload and indexing, cited answers, and role-based access. Verify SQL, SSO, and connectors with the company’s configuration if enabled.
- [ ] Restore a backup on a separate host and measure indexing and chat performance under expected load.

Admin-created accounts and a shared sign-in URL are available for a pilot. Expiring email invitations are a separate onboarding feature.

[Release acceptance checks](docs/PHASE_3_RELEASE.md#acceptance-still-open) · [Backup and restore](docs/12_Backup_and_Restore.md) · [Air-gapped deployment](docs/13_Air_Gapped_Deployment.md)

## Quickstart

Run the stack locally with **Docker Compose v2**. On Windows, run Docker Desktop with the Linux/WSL 2 engine. The first run needs internet access and room for container images, Python packages, and model files.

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

Start the frontend and text AI service along with their dependencies. Compose runs the one-shot `migrate` service before the backend starts.

```sh
docker compose up --build -d frontend ai-service
docker compose --profile ai ps
docker compose --profile ai exec ollama ollama pull qwen3.5:4b
docker compose --profile ai exec ollama ollama pull llama3.2:3b
docker compose --profile ai exec ollama ollama pull qwen2.5-coder:7b
```

Open **[http://localhost:5173](http://localhost:5173)** when the services are ready. The first upload and search may download the embedding and reranking models.

- **Without Docker** · Follow the [local Windows setup](LOCAL_RUNNING.md).
- **With scanned-page support** · On a host with Docker NVIDIA GPU support, add `ai-service-visual` to the `up` command. See the [deployment handbook](docs/10_Deployment_Handbook.md#gpu-limitation-and-text-only-development).
- **Local development ports** · PostgreSQL, Qdrant, and Ollama are internal by default. To expose only the data services you need on loopback, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres qdrant` from the same project directory.
- **To stop** · Run `docker compose --profile ai down` to stop the services and keep the stored data.

## Try it

1. **Sign up** to create an organization, a workspace, a default department, and its first Owner account.
2. **Upload a sample file** in **Documents**. Try a TXT file containing “The library is open Monday through Friday from 9 a.m. to 5 p.m.”
3. **Ask a question** in **Ask** once the queued indexing job finishes. Try “When is the library open?”
4. **Open the citation** to verify the source excerpt, edition label, or retained PDF page preview.
5. **Inspect access or retrieval** (as an authorized admin) using **RAG Playground** or **Permission Simulator**.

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
| [`apps/frontend`](apps/frontend/) | Workspace UI (Ask, Prompt Library, Compare, Documents, Admin, Playground, Simulator) | 5173 |
| [`apps/backend`](apps/backend/) | Authentication, RBAC, durable ingestion/ACL workers, and APIs | 5000 |
| [`apps/ai-service`](apps/ai-service/) | Ingestion, sanitization, hybrid retrieval, citations, comparison, routing, and NL-to-SQL | 8000 |
| [`apps/ai-service-visual`](apps/ai-service-visual/) | Optional scanned-page embeddings and visual Q&A | 8001 |

See the [text RAG evaluation results](docs/RAG_Evaluation_Results.md) for reproducible retrieval, answer quality and access-isolation measurements.

Explore the RAG evaluation harness in [`baseline/README.md`](baseline/README.md) (`evaluate.py`, `compare_metrics.py`) and the PostgreSQL text-to-SQL benchmark in [`apps/ai-service/benchmarks/text_to_sql/README.md`](apps/ai-service/benchmarks/text_to_sql/README.md).

## Checks

Run these commands from the repository root with Node.js 22.

```sh
npm --prefix apps/frontend ci
npm --prefix apps/frontend run lint
npm --prefix apps/frontend run build
npm --prefix apps/frontend test
npm --prefix apps/backend ci
npm --prefix apps/backend run lint
npm --prefix apps/backend test
```

The [local test guide](LOCAL_RUNNING.md#tests) has commands for Python unit tests, the evaluation harness, and the visual service. The [CI workflows](.github/workflows/ci.yml) also run PostgreSQL integration tests, RAG fixture regressions ([`ci_eval.yml`](.github/workflows/ci_eval.yml)), NL-to-SQL checks ([`nl-to-sql-ci.yml`](.github/workflows/nl-to-sql-ci.yml)), and visual AI tests ([`visual-ci.yml`](.github/workflows/visual-ci.yml)).

## Documentation

| Start here | Covers |
| --- | --- |
| [Features](FEATURES.md) | Current capability inventory and verification scope |
| [Local setup](LOCAL_RUNNING.md) · [Deployment](docs/10_Deployment_Handbook.md) | Services, configuration, and troubleshooting |
| [Project handbook](docs/01_Project_Handbook.md) · [Architecture](docs/05_System_Architecture.md) | Project goals and system design |
| [Backend](docs/06_Backend_Handbook.md) · [AI](docs/08_AI_Handbook.md) | APIs, Google Drive setup, RAG pipeline, and NL-to-SQL |
| [Roadmap](docs/11_Project_Roadmap.md) | Delivered capabilities and pending milestones |
| [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) | Pull requests, development checks, and vulnerability reporting |

## License

EKIP is licensed under the [MIT License](LICENSE).
