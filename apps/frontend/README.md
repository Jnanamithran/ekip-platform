# EKIP frontend

The frontend is the React 19 and Vite application in this directory. It
provides the browser UI for EKIP—including **Ask** (streaming SSE answers,
documents, SQL, automatic routing, claim verification, saved conversations,
branching, and shared threads), **Prompt Library**, **Compare documents**,
**RAG Playground** (with saved traces), **Permission Simulator**, **Documents**
(folders, versions, access controls, and region-highlighted previews),
**SourceVerificationDrawer**, **Admin Console**, **Data Sources**, **Audit
Log**, **Analytics**, **Knowledge Gaps**, **Evaluation Candidates**, the
`Ctrl/Cmd+K` **Command Palette**, and workspace/RBAC administration. The Express backend and
data services must also be running for authenticated features.

## Run locally

From this directory:

```powershell
npm ci
npm run dev
```

Set `VITE_API_URL` in `.env` to the backend URL used by the browser, normally
`http://localhost:5000`. Open <http://localhost:5173>.

## Checks

```powershell
npm run lint
npm run build
npm test
```

For full-stack setup, Docker, environment configuration, and user instructions,
see the repository [README](../../README.md).
