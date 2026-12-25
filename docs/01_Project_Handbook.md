# Project Handbook

## Purpose

EKIP is a local-first knowledge platform for organizing company documents and
answering questions from content a signed-in user is permitted to see. The
project combines a browser application, API, relational database, vector
search, and local language models.

EKIP provides a self-hosted reference stack and an automated regression suite.
Review the [deployment checks](10_Deployment_Handbook.md#production-deployment-checks)
before configuring it for organizational data.

## Repository map

| Path | Responsibility |
| --- | --- |
| `apps/frontend` | React 19/Vite user interface (Ask with streaming answers, Prompt Library, Compare documents, Permission Simulator, Documents, Knowledge Gaps, Evaluation Candidates, Admin Console) |
| `apps/backend` | Express APIs, authentication, RBAC, Prisma data model, durable job/ACL workers, conversations, traces, integrations |
| `apps/ai-service` | Text document ingestion, sanitization, structure-aware chunking, RAG, claim verification, comparison, query routing, citations, and NL-to-SQL API |
| `apps/ai-service-visual` | Optional scanned-page indexing and visual Q&A |
| `baseline`, `evaluate.py`, `compare_metrics.py` | RAG evaluation harness, baseline metrics, and CI regression gate |
| `docs` | Architecture, service handbooks, deployment notes, roadmap, and historical project records |
| `docker-compose.yml` | Local multi-service development stack |

## User capabilities

- Create an organization and its first workspace, department, and protected
  Owner account.
- Sign in, upload supported documents (PDF, DOCX, XLSX, CSV, TXT, PPTX, and
  Markdown) or folders,
  track durable indexing jobs, manage document folders/editions/**Supersedes**
  links, and ask questions across saved, branched, and workspace-shared
  conversations with streaming cited answers, edition-aware citations, PDF
  region highlights, `SourceVerificationDrawer`, claim verification,
  unsupported-sentence flags, and conflict reporting.
- Query authorized external PostgreSQL data sources in plain language via
  **Ask** with table, column, and row-level policies, charts, and CSV export, or
  let the unified router choose Documents, SQL, or both automatically.
- Compare two authorized document editions side by side, manage personal and
  workspace prompts in **Prompt Library**, and navigate permitted screens with
  the `Ctrl/Cmd+K` **Command Palette**.
- View retained PDF originals at cited pages, region-highlighted page images,
  extracted text/spreadsheet excerpts, or visual page images when available.
- Review workspace settings, users, departments, ranked custom roles, query and
  retrieval analytics, **Knowledge Gaps**, **Evaluation Candidates**,
  append-only audit logs, and configured source connectors according to
  permission.
- Test document eligibility without LLM calls in **Permission Simulator**.
- Ask which indexed documents are currently accessible. Role-list answers
  require an authorized role-list permission; upload permission alone does not
  grant access to role or user administration.
- Import supported Google Drive files through the authorized integration flow,
  or use workspace-configured scheduled connectors.
- Run a bounded, read-only Spreadsheet Query against an accessible retained
  CSV or XLSX file when the required personal-data permission is granted.

Organizations can define custom roles that apply organization-wide or to one
department. The protected Owner role remains organization-wide, and a
department-scoped role can only be assigned to a user whose primary department
matches, and requires department-management access. Authorization is enforced
at the backend and retrieval layers, not only by hiding controls in the
frontend.

## Local development

The simplest full-stack setup is Docker Compose. To run application code
directly on Windows, install PostgreSQL, Qdrant, and Ollama locally and start
the backend, AI service, and frontend in separate terminals. Follow the
step-by-step [README](../README.md).

## Development conventions

- Branch names should describe the work and use an area prefix when useful
  (`backend/`, `frontend/`, `ai/`, `docs/`, `test/`, `devops/`).
- Use commit subjects in `type(scope): summary` form, for example
  `fix(backend): validate workspace access`.
- Keep authorization checks server-side and derive identity and tenant context
  from verified credentials.
- Do not commit secrets, private `.env` files, uploads, generated model data,
  or local databases.
- Update the README or relevant handbook when a command, endpoint, or system
  behavior changes.
- Pull requests should state related issues with `Closes #<number>` when the
  change completes an issue. Follow the repository pull request template.

## Further reading

- [System architecture](05_System_Architecture.md)
- [Backend handbook](06_Backend_Handbook.md)
- [AI handbook](08_AI_Handbook.md)
- [Deployment handbook](10_Deployment_Handbook.md)
- [Roadmap](11_Project_Roadmap.md)
