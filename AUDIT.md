# EKIP Pre-Release Audit — Phase 1 Report

**Branch:** `release/audit` (branched from `main` @ `6dd8175`)  
**Date:** 2026-12-26  
**Scope:** 628 tracked files (17 lockfiles/media assets skipped; 611 text/source/config/migration/script files).

## Automated Checks Run (Phase 1)

| Check | Result | Notes |
|---|---|---|
| Backend `oxlint -D no-undef` | PASS (0 errors) | Checked `apps/backend/src` against Node globals |
| Backend Jest (`npm test -- --silent`) | PASS (44/46 suites, 355 passed, 25 skipped, 0 failed) | 2 DB-backed suites skipped without live Postgres |
| Frontend `npm run lint` (`oxlint`) | PASS (0 errors, 33 warnings) | React Compiler `set-state-in-effect` / `purity` / `only-export-components` warnings |
| Frontend `npm run build` (`vite build`) | RUNNING | Started in background |
| `playground:run` / `RagPlayground` / `PLAYGROUND_RUN` search | PASS (0 hits) | Clean in `apps/backend/src`, `apps/frontend/src`, `apps/ai-service` |
| Hardcoded secret pattern scan | PASS (0 hits) | Scanned `apps/backend/src`, `apps/frontend/src`, `apps/ai-service`, `apps/ai-service-visual` (excl. migrations/tests/lockfiles) |

## Skipped Files (17)
- Lockfiles, images, icons, fonts, and media (`package-lock.json`, `.mp4`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.ico`, `.svg`, `.pdf`, `.woff`/`woff2`).

## Findings

| ID | Severity | Location | Status | Finding & Proposed Fix |
|---|---|---|---|---|
| **A-01** | **Blocker** | `apps/backend/src/routes/knowledge.routes.js:177` | CONFIRMED | `PUT /knowledge/answers/:id/verification` returns `edition: document.version_number`, where `document` is undefined (`ReferenceError` / HTTP 500 after DB commit). **Fix:** remove `edition: document.version_number` from response (fix already staged in PR #666). |
| **A-02** | **Blocker** | `apps/backend/src/routes/organization.routes.js:8` | CONFIRMED | `POST /organizations` is public with no opt-out or setup token, letting any network caller create an org with `is_owner: true`. **Fix:** gate with `EKIP_ALLOW_OPEN_SIGNUP=false` and `EKIP_SIGNUP_TOKEN` (fix already staged in PR #666). |
| **A-03** | **High** | `apps/backend/src/services/connectorSync.js` | CONFIRMED | `syncSource()` assigns one top-level `source.role_ids` to every file recursively in subfolders (e.g. `02_hr_only`, `03_finance_only`). **Fix:** add per-subfolder role mapping or require explicit subfolder preview/confirmation before scheduling. |
| **A-04** | **High** | `apps/backend/src/controllers/adminModules.controller.js`, `admin.routes.js`, `schema.prisma` | CONFIRMED | 6 admin modules (`SearchSettings`, `DocumentProcessingConfig`, `TokenRateLimit`, `SlackBotConfig`, `AgentAction`, `DocumentSet`) are saved to DB with zero runtime consumers. Not exposed in `nav.js`. **Fix:** remove or clearly feature-flag until implemented. |
| **A-05** | **Medium** | `apps/ai-service/retrieval/rbac_filter.py:27`, `retrieval/sparse_search.py:30-46` | CONFIRMED | `fetch_authorized_chunks()` silently truncates at `MAX_AUTHORIZED_CHUNKS = 10_000` and rebuilds `BM25Okapi` per query. Only affects RAG Playground and structured spreadsheet `/compare` (live `/ask`, `/research`, `/compare` use Qdrant native hybrid + RRF). **Fix:** return truncation flag to callers or migrate Playground to Qdrant native sparse. |
| **A-06** | **Medium** | `apps/backend/src/services/connectorSync.js:127`, `ai.controller.js:1806` | CONFIRMED | Document Source Tracking schema/migration exist on `main`, but `connectorSync.js` and `ingest()` do not yet persist `source_kind`/`source_connector_id`/`source_name`, and `DocumentLibrary.jsx` does not yet show source tabs/counts. **Fix:** finish wiring backend + UI (partial fix in PR #666). |
| **A-07** | **Medium** | `ops/backup_restore.py:71-76` | CONFIRMED | Backups are strictly manual and offline (`require_quiescent()` refuses to run while writers are active); no scheduled backup runner in Compose. **Fix:** document/add scheduled backup job or hot backup flow. |
| **A-08** | **Medium** | `apps/backend/src/prisma/migrations/` | CONFIRMED | Duplicate timestamps (`20261209000000`, `20261220000000`, `20261222000000`) and future-dated migrations (`20261223000000`–`20261231120000`). Do NOT delete applied migrations; keep CI `check-order` enforcing monotonicity for new ones. |
| **A-09** | **Low** | `apps/backend/src/services/documentFolders.js:76-80` | CONFIRMED | Redundant `if/else` where both branches execute the same statement. **Fix:** simplify to one line. |
| **A-10** | **Low** | `apps/backend/src/routes/publicApi.routes.js:46` | CONFIRMED | Corrupted dash characters (`1?80 characters`, `1?90 days`). **Fix:** replace `?` with `-`. |
| **A-11** | **Low** | `apps/backend/src/controllers/adminModules.controller.js:168` | CONFIRMED | Unused `queryHistoryUsers` function. **Fix:** remove. |
| **A-12** | **Low** | `apps/backend/src/controllers/ai.controller.js:33` | CONFIRMED | `AI_SERVICE_HEADERS` is read once at module load time instead of per request. **Fix:** compute dynamically. |

## Reviewed Checklist (Core Paths Verified)
- [x] `apps/backend/src/app.js`, `index.js`
- [x] `apps/backend/src/routes/*` (16/16)
- [x] `apps/backend/src/controllers/*` (24/24)
- [x] `apps/backend/src/middleware/auth.middleware.js`, `publicApiAuth.js`
- [x] `apps/backend/src/services/documentAuthorization.js`, `connectorSync.js`, `connectorAdapters.js`, `drivePermissions.js`, `federation.js`, `modelRegistry.js`, `operationalMetrics.js`, `piiMasking.js`, `remoteConnectorHttp.js`, `sqlSourceAuthorization.js`, `organizationBootstrap.js`, `askSettings.js`
- [x] `apps/backend/src/utils/integrationSecurity.js`, `postgresReadOnly.js`, `sqlSourceConnection.js`
- [x] `apps/ai-service/main.py`, `retrieval/service.py`, `ask.py`, `playground.py`, `rbac_filter.py`, `sparse_search.py`, `hybrid_search.py`
- [x] `docker-compose.yml`, `docker-compose.cpu.yml`, `docker-compose.dev.yml`, `.env.example`, `ops/*`
- [ ] Remaining `apps/frontend/src/*`, `apps/ai-service/*` (non-retrieval), `apps/ai-service-visual/*`, `apps/website/*`, `docs/*` — not yet individually read in full.

## Phase 1 Verdict
**DO NOT RELEASE** for general customers until Blockers **A-01**, **A-02** (already in PR #666), and High **A-03** / **A-04** are resolved. Ready for internal pilot/demo once PR #666 merges.
