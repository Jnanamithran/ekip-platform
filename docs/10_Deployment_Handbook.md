# Deployment Handbook

Use this guide to run the reference stack and plan its operation. See the
[native Windows guide](../LOCAL_RUNNING.md) for running application processes
outside Docker.

## Requirements

### Docker Compose

- Windows 10/11 with Docker Desktop and the Linux/WSL 2 engine, or a compatible
  Docker Engine and Compose v2 installation.
- Internet access and enough free disk space for images, Python packages, and
  downloaded models.
- NVIDIA GPU support configured in Docker for the visual service in the full
  `ai` profile.

### Running application processes directly

- Node.js 22 and npm for the backend and frontend.
- Python 3.11 for the text AI service.
- PostgreSQL, Qdrant, and Ollama installed and running locally.

## Docker Compose startup

Configure `JWT_SECRET`, `AI_SERVICE_API_KEY`, `POSTGRES_PASSWORD`,
`TOKEN_ENCRYPTION_KEY`, and `OAUTH_STATE_SECRET` in the root `.env` file.
The backend and both AI services must share the same private AI service key.
Protected AI endpoints require that key. [Quickstart](../README.md#quickstart)

Then build and start:

```powershell
docker compose up --build -d backend frontend ai-service
docker compose --profile ai ps
docker compose --profile ai exec ollama ollama pull qwen3.5:4b
docker compose --profile ai exec ollama ollama pull llama3.2:3b
docker compose --profile ai exec ollama ollama pull qwen2.5-coder:7b
```

The dedicated `migrate` container runs the lockfile-installed Prisma CLI.
Compose waits for successful migration before starting the backend. Initial
image builds and model downloads can take a while. Once ready:

- Frontend: <http://localhost:5173>
- Backend health: <http://localhost:5000/health>
- Text AI health: <http://localhost:8000/health>
- Qdrant dashboard with the [development port override](../docker-compose.dev.yml): <http://localhost:6333/dashboard>

### GPU limitation and text-only development

The startup command above selects the text stack. For scanned-page indexing,
add `ai-service-visual` to the `up` command on a host with an NVIDIA GPU and
Docker GPU support.

Do not concurrently run a Compose service and a local instance of that same
service; both attempt to bind the same host port.

## Upgrades

Back up PostgreSQL and retained documents before deploying a new revision.
Keep the same Compose project name and credential encryption key. Rebuild
and start the existing stack with the same service selection you used for
installation. For a text deployment:

```sh
docker compose up --build -d backend frontend ai-service
docker compose logs migrate
docker compose --profile ai ps --all
```

Check that `migrate` exited successfully and the backend is healthy. If
migration fails, inspect its logs before starting the API. For other
orchestrators, run the backend Dockerfile's `migrate` target as a deployment
job and start the `runtime` target after the job succeeds.

## Running application code without Docker

Follow the [native setup guide](../LOCAL_RUNNING.md) for service order,
environment templates, migration commands, and development tests.

## Verification and troubleshooting

```powershell
docker compose ps
docker compose logs --tail 100
docker compose logs --tail 100 backend
docker compose logs --tail 100 ai-service
docker compose logs --tail 100 frontend
```

Check that host ports `5173` and `5000` (plus `8000` when exposed) are
available. Note that `docker-compose.yml` keeps PostgreSQL (`5432`), Qdrant
(`6333`), and Ollama (`11434`) internal to the Compose network by default; use
`docker compose -f docker-compose.yml -f docker-compose.dev.yml --profile ai up -d`
when host tools need loopback access to those ports. Also ensure multiple
backend worker instances share `UPLOAD_STORAGE_DIR` so queued ingestion and
cleanup workers can read/remove retained files.

If backend startup fails, confirm the root Compose `.env` has all five required
values, the database is healthy, and Prisma migrations complete. If the AI service
cannot connect, check that its URLs use `localhost` for local processes and
Compose service names for containers. For a GPU-related error, use a
GPU-enabled Docker setup or run without the visual service.

## Stop and persistence

```powershell
docker compose --profile ai down
```

This stops containers and preserves named volumes. `docker compose --profile ai down -v`
deletes persisted database, Qdrant, Ollama, and upload data. Use it only when
you explicitly intend to discard all of that data.

## Local model queue

Compose sends text chat, SQL generation and optional ingestion enrichment to the internal Ollama
gateway. One inference request runs at a time. Interactive requests normally run first. After four
interactive requests, a waiting background request gets a slot. The gateway caps the waiting queue
at 32 by default. Set OLLAMA_QUEUE_DEPTH to adjust it.

For native runs, start the gateway from apps/ai-service with
python -m uvicorn inference_queue:app --host 127.0.0.1 --port 11435. Point OLLAMA_URL in the
text AI service to http://127.0.0.1:11435 while Ollama stays on port 11434. Start Ollama with
OLLAMA_NUM_PARALLEL=1 and OLLAMA_MAX_LOADED_MODELS=1. Use Ollama directly for model installation.

Gateway logs include queue wait, runtime, cancellations and backlog. Its internal /api/ps endpoint
forwards Ollama model residency and VRAM figures. The separate visual service still uses its own
device scheduling.

## Production deployment checks

- Terminate HTTPS at your gateway and set `VITE_API_URL` at frontend build time
  and `FRONTEND_ORIGINS` to the deployed frontend origins. For a gateway on
  the same host, set `EKIP_PUBLIC_BIND_ADDRESS=127.0.0.1`. The AI service ports
  default to loopback. Restrict PostgreSQL, Qdrant, Ollama, and internal AI
  service access to their intended callers.
- Configure `TRUST_PROXY` only with the exact addresses or CIDRs of reverse
  proxies that sanitize forwarded headers. Run one backend replica with its
  built-in process-local rate limits, or enforce shared throttling at the
  gateway before increasing the replica count. [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/)
- For external PostgreSQL connectors, set `SQL_SOURCE_ALLOWED_HOSTS` and
  `SQL_SOURCE_REQUIRE_TLS=true` in both the backend and text AI service.
  Supply trusted CA roots via `NODE_EXTRA_CA_CERTS` and `PGSSLROOTCERT` where
  needed. The application checks the requested host name. Enforce permitted
  destinations at the network layer for both services. Verify each approved
  source with a restricted read-only account. [PostgreSQL TLS options](https://www.postgresql.org/docs/current/libpq-ssl.html)
- Store and back up PostgreSQL, retained uploads, Qdrant snapshots, and the
  credential encryption key. Test restoring in a separate environment.
  Backend workers and the visual service need consistent shared storage.
- Verify permissions and tenant isolation with sample users. Run a real
  end-to-end ingestion, retrieval, citation, revocation, and restore test
  against the deployment. Validate model capacity and latency on the
  intended hardware, including the visual path if enabled.

## Monitoring Ask and ingestion

The backend and text AI service expose Prometheus text metrics at `/metrics`.
Both expect the `x-ekip-service-key` header with the configured
`AI_SERVICE_API_KEY`. Keep these targets on the internal network and load the
header value from your scraper's secret configuration. Scrape each replica
individually. The backend's JSON endpoint at `/ops/metrics` remains available.

- The text AI service reports Ask and Research duration by outcome and a
  histogram of the top reranker score for uncached searches.
- The backend reports request durations by operation and status, counts of
  ingestion jobs by status, and pending index operations by kind. An
  `ekip_backend_queue_metrics_up` value of `0` means the backlog could not be read.

Use histogram buckets for latency percentiles. For example, this query shows
the 95th percentile over five minutes. Replace `0.95` with `0.5` for the median.

```promql
histogram_quantile(0.95, sum by (le) (rate(ekip_ai_ask_duration_seconds_bucket[5m])))
```

Divide the `not_found` rate by the rate of completed answers, conflicts, and
abstentions to track the share of completed searches without an answer.

```promql
sum(rate(ekip_ai_ask_duration_seconds_count{outcome="not_found"}[5m]))
/
sum(rate(ekip_ai_ask_duration_seconds_count{outcome=~"answer|not_found|conflict"}[5m]))
```

## Configuration and secret handling

Keep root and service `.env` files private and out of version control. Compose
uses the root `.env` (for required secrets plus optional overrides such as
`RETRIEVAL_TRACE_RETENTION_DAYS`, `LLM_MODEL`, `LLM_FALLBACK_MODEL`, `LLM_KEEP_ALIVE`, `LLM_THINKING`, `SQL_MODEL`, `CHUNKING_STRATEGY`,
`PARENT_CONTEXT_ENABLED`, `CONTEXTUAL_RETRIEVAL_ENABLED`,
`EKIP_AI_BIND_ADDRESS`, `EKIP_PUBLIC_BIND_ADDRESS`,
`SQL_SOURCE_ALLOWED_HOSTS`, `SQL_SOURCE_REQUIRE_TLS`, and `TRUST_PROXY`); local
backend startup uses `apps/backend/.env`. Optional Google Drive OAuth settings
are described in the [backend handbook](06_Backend_Handbook.md#google-drive-apis).
Never copy real secrets into command output, documentation, or issue reports.
