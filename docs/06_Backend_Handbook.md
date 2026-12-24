# Backend Handbook

The backend is the Express application in `apps/backend`. It owns identity,
organization scoping, application APIs, PostgreSQL access through Prisma, and
the proxy between the browser and AI service.

## Local setup

Install Node.js, run PostgreSQL, and create the `ekip` database. Create
`apps/backend/.env` using the example file as a guide:

```dotenv
DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/ekip?schema=public"
JWT_SECRET=use-a-long-private-random-value
PORT=5000
AI_SERVICE_URL=http://localhost:8000
QDRANT_URL=http://localhost:6333
UPLOAD_STORAGE_DIR=uploads
FRONTEND_ORIGINS=http://localhost:5173
```

From the backend directory:

```powershell
npm ci
npm exec --offline -- prisma generate
npm exec --offline -- prisma migrate deploy
npm run dev
```

The backend runs three background timers on startup: durable document
ingestion (`nextDocumentIngestion`), Qdrant index/ACL outbox sync
(`nextDocumentIndexOperation`), and daily retrieval-trace retention cleanup
(`startRetrievalTraceRetention`, controlled by `RETRIEVAL_TRACE_RETENTION_DAYS`).
The package scripts are `dev` (nodemon), `start` (Node), `test` (Jest),
`lint` (oxlint), and `migrate:qdrant-roles` (Qdrant ACL backfill script).
The separate Compose `migrate` service applies migrations before starting the
backend. [Deployment guide](10_Deployment_Handbook.md#upgrades)

## Authentication and roles

The API uses signed access JWTs and rotating refresh tokens. The backend
verifies access tokens and attaches user, organization, workspace, department,
and role information to the request (`req.user`). Protected AI requests forward
the validated identity context to the AI service.

Authorization uses **named permissions** (`apps/backend/src/utils/permissions.js`)
and an organization **Owner** flag (`is_owner`):

- **Custom roles (`OrganizationRole`)**: Organization-wide or department-scoped
  roles built from `PERMISSIONS` (20 assignable grants: `data:query`,
  `data_sources:manage`, `documents:search`, `documents:upload`,
  `documents:delete`, `documents:reindex`, `documents:manage_access`,
  `playground:run`, `permissions:simulate_roles`, `permissions:simulate_users`,
  `evaluations:manage`, `drive:connect`, `drive:import`, `users:manage`,
  `roles:manage`, `departments:manage`, `prompts:manage_team`,
  `workspace:manage`, `analytics:view`, `knowledge_gaps:view`).
- **Owner (`is_owner`)**: Protected organization owner created at signup; holds
  `OWNER_PERMISSIONS` (all 20 `PERMISSIONS` plus `audit:view`, 21 total).

Protected route groups apply `authenticate`, `requirePermission`, and
`requireAnyPermission` middleware. The Google OAuth callback is a public relay
only; the browser completes the one-time exchange through an authenticated route.

Manage Roles groups the Playground and both Simulator modes under **Testing
tools**. Each grant requires document search for the tool to open. The backend
applies tenant, department, and hierarchy checks to the selected target. The
permission migration grants existing roles the testing tools they already had
access to. `roles:manage` covers creating, editing, deleting, and reordering
roles subject to hierarchy rules.

### Authentication and role endpoints

| Method and path | Purpose |
| --- | --- |
| `POST /organizations` | Create organization, initial workspace/department, and Owner account |
| `POST /auth/login` | Verify credentials and issue tokens |
| `POST /auth/refresh` | Rotate a refresh token |
| `POST /auth/logout` | Revoke a refresh token |
| `GET /auth/me` | Return the authenticated user's identity |
| `POST /auth/change-password` | Change current user's password |
| `GET`, `POST /roles`, `PATCH`, `DELETE /roles/:id` | List or manage custom roles |
| `PATCH /roles/:id/reorder` | Reorder roles subject to the caller's rank |

Password policy and account lockout are enforced when setting credentials and
logging in. Refresh tokens are stored hashed, and successful refresh replaces
the previous token.

## Main API surface

### Admin APIs

All `/admin` endpoints are permission-gated (`users:manage`, `workspace:manage`,
`departments:manage`, `analytics:view`, `audit:view`, `data_sources:manage`,
`evaluations:manage`, `knowledge_gaps:view`):

| Method and path | Purpose |
| --- | --- |
| `GET /admin/analytics/queries` | Organization query counts for recent 7 UTC days (`analytics:view`) |
| `GET /admin/analytics/retrieval` | 7-day retrieval trace count, average latency, and prompt/output tokens (`analytics:view`) |
| `GET /admin/knowledge-gaps` | 90-day clustered unanswered questions scoped by manageable departments (`knowledge_gaps:view` or `workspace:manage`) |
| `GET /admin/evaluation-candidates`, `GET .../export`, `PATCH .../:id` | Review, approve/reject, and export synthetic feedback evaluation fixtures (`evaluations:manage` or `workspace:manage`) |
| `GET /admin/audit`, `GET /admin/audit/export` | Paginated append-only audit log and CSV export (`audit:view`) |
| `GET`, `POST /admin/users` | List or create users |
| `PATCH /admin/users/:id` | Update user details |
| `POST /admin/users/:id/reset-password` | Reset a user's password |
| `PATCH /admin/users/:id/deactivate` | Deactivate a user |
| `PATCH /admin/users/:id/reactivate` | Reactivate a user |
| `GET`, `POST /admin/workspaces` | List or create workspaces |
| `GET /admin/workspaces/:workspaceId` | Workspace dashboard data |
| `PATCH /admin/workspaces/:workspaceId` | Update workspace |
| `GET`, `POST /admin/departments`, `GET`, `PATCH`, `DELETE /admin/departments/:id` | Manage workspace departments |
| `GET /admin/data-sources`, `POST /admin/data-sources`, `PATCH /admin/data-sources/:id`, `DELETE /admin/data-sources/:id` | Create, list, update, or delete external PostgreSQL data sources (`data_sources:manage` or `workspace:manage`) |
| `POST /admin/data-sources/:id/test-connection` | Verify external PostgreSQL connectivity and read-only privileges |
| `GET /admin/data-sources/:id/schema`, `POST .../schema/refresh` | Inspect or refresh external schema metadata |
| `GET`, `PUT /admin/data-sources/:id/policy` | Configure table grants, column grants, and tenant row policies |
| `POST /admin/data-sources/:id/activate`, `POST .../deactivate` | Enable or disable a data source for Ask queries |

The backend enforces organization, workspace, and department boundaries for
administration.

`PATCH /admin/data-sources/:id` accepts a display name and/or a replacement
password. Replacement credentials must pass the same host allowlist,
read-only-role, and row-level-security checks as connection verification before
they are encrypted and saved. Responses expose only public data-source fields;
audit metadata records changed field names, never credential values. Updates
leave table, column, and row-policy grants intact.

### AI and document APIs

Protected `/ai` endpoints include (plus `POST /ai/ingestion-jobs/:id/progress`
for internal AI-service job callbacks):

| Method and path | Purpose |
| --- | --- |
| `POST /ai/ask` | Query knowledge base (supports incremental SSE answer tokens when `stream=true`, follow-up context, `verify_claim`, and current-access rechecks before each token and the final response) |
| `POST /ai/route/classify` | Classify question intent (`documents`, `sql`, or `both`) within user permissions |
| `POST /ai/compare` | Compare two authorized document editions side by side |
| `GET`, `POST /ai/prompts`, `PATCH`, `DELETE /ai/prompts/:id` | List, create, update, or delete personal and workspace-shared saved prompts |
| `GET /ai/index-scope` | Return active document scope for retrieval |
| `POST /ai/authorize-context` | Pre-generation PostgreSQL grant & access-version check |
| `GET /ai/sql/sources`, `POST /ai/sql/ask` | List queryable PostgreSQL sources and run NL-to-SQL queries |
| `POST /ai/ask/progress`, `GET /ai/ask/progress/:requestId` | Report/read answer progress |
| `GET /ai/history`, `DELETE /ai/history` | List (optional `conversation_id`) or clear the current user's document/SQL answer history; saved SQL results are included only while current source, table, column, and row-policy authorization still matches |
| `POST /ai/history/:historyId/rating`, `POST /ai/history/:historyId/feedback` | Rate a document answer (`up`/`down`) or submit consented evaluation feedback |
| `GET`, `POST /ai/conversations`, `PATCH`, `DELETE /ai/conversations/:id` | Create, list, rename, or delete saved conversation threads |
| `POST /ai/conversations/:id/branches` | Branch a conversation from a prior turn after rechecking document access |
| `POST /ai/conversations/:id/shares`, `DELETE .../:viewerId`, `GET /ai/shared-conversations`, `GET /ai/shared-conversations/:id` | Share conversations with workspace members and read shared turns with live permission checks |
| `GET /ai/playground/options`, `GET /ai/playground/traces`, `GET /ai/playground/traces/:id`, `POST /ai/playground`, `POST /ai/playground/authorize-context` | Role-scoped Playground, persisted retrieval traces, and context recheck, gated by `documents:search` and `playground:run` |
| `GET /ai/permission-simulator/options`, `POST /ai/permission-simulator` | Document eligibility and passage check, gated by `documents:search` and the caller's `permissions:simulate_users` or `permissions:simulate_roles` grant |
| `POST /ai/ingest` | Upload a document (`202` queued job, `200` unchanged or access-updated match, `409` to confirm replacement when grants differ) |
| `POST /ai/documents/:id/reindex` | Queue a durable reindex job (`202`), preserving active version until publish |
| `GET /ai/documents/:id/versions`, `PATCH /ai/documents/:id/supersedes` | List publication editions and set **Supersedes** target |
| `PATCH /ai/documents/:id/access` | Update document role grants and enqueue ACL-revision sync |
| `GET /ai/folders`, `PATCH /ai/folders/:id/access` | List accessible document folders and update inherited folder access |
| `DELETE /ai/folders/:id` | Delete a folder and descendants after checking access to the whole tree. Queues file and Qdrant cleanup for contained documents. |
| `POST /ai/documents/:id/progress` | Update document indexing progress |
| `GET /ai/documents` | List visible documents by `q` (filename or folder), `status`, and `sort` (`newest`, `oldest`, `name`). Use `limit` (1–100) and `cursor` with the same filters and sort. |
| `GET /ai/documents/:id/preview` | Stream an authorized retained original (edition-checked) |
| `GET /ai/documents/:id/page-image/:page_num` | Stream a rendered visual-page image (`Cache-Control` disabled) |
| `DELETE /ai/documents/:id` | Delete document record and queue cleanup across Qdrant/files/images (`202` if async cleanup pending) |
| `GET /ai/health` | Check the AI service connection |

Uploads have a 50 MB limit. User and tenant fields come from the authenticated
context; clients must not be allowed to assign themselves another tenant's
permissions.

### Google Drive APIs

Google Drive integration is available through the frontend Integrations page
and these backend routes:

| Method and path | Purpose |
| --- | --- |
| `GET /integrations/google/connect` | Start OAuth connection |
| `GET /integrations/google/callback` | Relay provider code and state to the initiating browser |
| `POST /integrations/google/complete` | Validate and consume the short-lived authenticated OAuth flow, then store encrypted tokens |
| `GET /integrations/google/status` | Check connection status |
| `GET /integrations/google/folders` | List Drive folders |
| `GET /integrations/google/files` | List supported Drive files |
| `POST /integrations/google/import` | Import files into the durable ingestion queue with EKIP role access |
| `DELETE /integrations/google/disconnect` | Remove the connection |

Import accepts PDF, DOCX, XLSX, CSV, or TXT files. Drive sharing permissions are
not copied; EKIP's selected roles control access. Configure Google OAuth
credentials and encryption/state secrets only when enabling the integration.

## Rate limiting and security behavior

The backend includes request limits for login, refresh, signup, AI queries,
uploads, and Drive imports. Limits and policy configuration are documented in
`apps/backend/.env.example` and enforced by middleware.

Additional behaviors include account lockout after repeated failed logins,
password-policy checks, deactivation, hashed rotating refresh tokens, scoped
document access, and encryption for stored Google OAuth tokens. These controls
do not replace a production security review, HTTPS, centralized rate limiting,
or operational monitoring.

### Source connectors

| Method and path | Purpose |
| --- | --- |
| `DELETE /connectors/:id` | Workspace managers can remove an idle connector and its scheduled sync state. Synced documents are retained; Drive copies are hidden because source permissions can no longer be refreshed. Returns `409` while a sync lease is active. |

Deleting a connector removes its connector-specific stored credentials, but
does not disconnect the workspace's Google OAuth integration.

## Database and migrations

Prisma schema: `src/prisma/schema.prisma`

Migrations: `src/prisma/migrations/`

For normal startup or a clean local install:

```powershell
npx prisma generate --schema src/prisma/schema.prisma
npx prisma migrate deploy --schema src/prisma/schema.prisma
```

When intentionally creating a schema migration during development, use Prisma
migration tooling and commit the resulting migration directory with the schema
change. Do not edit a deployed migration in place.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Access-token signing secret |
| `PORT` | No | HTTP port; defaults to 5000 in the project setup |
| `AI_SERVICE_URL` | No | Text AI service base URL |
| `AI_SERVICE_API_KEY` | Yes (AI/progress) | Shared service key (`>= 32` chars) for AI service and ingestion progress callbacks |
| `QDRANT_URL` | No | Qdrant URL for document operations |
| `FRONTEND_ORIGINS` | No | Comma-separated allowed frontend origins |
| `TRUST_PROXY` | No | Comma-separated IP/CIDR list for Express `trust proxy` |
| `SQL_SOURCE_ALLOWED_HOSTS` | No | Comma-separated host allowlist for external PostgreSQL data sources |
| `SQL_SOURCE_REQUIRE_TLS` | No | Require verified TLS (`true`/`false`) for external PostgreSQL connections |
| `RETRIEVAL_TRACE_RETENTION_DAYS` | No | Days to retain `RetrievalTrace` rows (default `30`, `1`–`3650`) |
| `DOCUMENT_INGEST_WORKERS` | No | Number of background ingestion workers (default `2`) |
| `UPLOAD_STORAGE_DIR` | No | Private retained upload directory |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Drive only | Google OAuth client |
| `TOKEN_ENCRYPTION_KEY` | Drive only | Encrypts tokens at rest |
See [`.env.example`](../apps/backend/.env.example) for other rate-limit and
OAuth settings. Never put real values in documentation, screenshots, or
commits.

## Testing

From `apps/backend`:

```powershell
npm ci
npm test
```

The test suite is in `apps/backend/tests`. Run lint and Prisma schema validation with:

```powershell
npm run lint
npx prisma validate --schema src/prisma/schema.prisma
```
