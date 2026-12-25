# Workspace experience

Run the backend, frontend, and AI service together. Docker Compose applies
Prisma migrations before the backend starts. For a standalone deployment,
run `npx prisma migrate deploy --schema src/prisma/schema.prisma` and
`npx prisma generate --schema src/prisma/schema.prisma` from `apps/backend`
before starting the updated backend.

## Model providers

The default text-generation path uses a local Ollama model. A workspace
administrator can configure approved local or external providers in
**Admin Console → Models**. Model availability in Ask depends on the
workspace configuration and the caller's role. External generation is an
explicit data-egress choice: only send internal evidence to providers allowed
by the configured workspace policy.

For a custom model server, configure matching
`EKIP_LOCAL_MODEL_ORIGINS` or `EKIP_EXTERNAL_MODEL_ORIGINS` in the backend
and AI service. External servers must use HTTPS. Keep `TOKEN_ENCRYPTION_KEY`
stable across deployments; it protects saved provider credentials.

## Web search

Public web search is currently unavailable in Ask. The Ask API returns
`WEB_SEARCH_UNAVAILABLE` for requests that enable it. Do not follow older
instructions to configure a search provider or enable web search in the
workspace UI. EKIP Ask searches accessible workspace documents and authorized
SQL sources instead.
