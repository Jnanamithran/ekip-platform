# EKIP frontend

This directory contains EKIP's React 19 and Vite browser application. It
provides Ask, saved conversations, prompts, document upload and previews,
document comparison, the Permission Simulator, and permission-gated
administration. The Express API and required data services must also be
running for authenticated features. See the repository [README](../../README.md)
for the product overview and [local setup guide](../../LOCAL_RUNNING.md) for
the complete development stack.

## Run locally

From this directory:

```powershell
npm ci
npm run dev
```

Set `VITE_API_URL` in `.env` to the backend URL used by the browser, normally
`http://localhost:5000`. Open <http://localhost:5173>. To run from the
repository root instead, use `npm --prefix apps/frontend run dev`.

## Checks

```powershell
npm run lint
npm run build
npm test
```

Run the scripts from this directory, or use `npm --prefix apps/frontend`
from the repository root.
