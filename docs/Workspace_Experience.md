# Workspace experience

Deploy the backend, frontend, and AI service together. Docker Compose runs the Prisma migration through the existing migration service. For a standalone deployment, run `npx prisma migrate deploy --schema src/prisma/schema.prisma` and `npx prisma generate --schema src/prisma/schema.prisma` from `apps/backend` before starting the updated backend.

## Models and web search

- In **Admin Panel → Models & Providers**, add an Ollama server and discover its models or enter a model tag directly. Local and role-authorized models appear in the chat composer immediately after bootstrap refresh. An enabled local model can serve as the workspace fallback.
- Set matching `EKIP_LOCAL_MODEL_ORIGINS` and `EKIP_EXTERNAL_MODEL_ORIGINS` in the backend and AI service for optional custom servers. Use comma-separated origins with a scheme and port where applicable. Custom external model servers require HTTPS. Set `EKIP_SEARCH_ORIGINS` on the backend before adding self-hosted SearXNG.
- Keep `TOKEN_ENCRYPTION_KEY` stable across deployments. It protects saved search and provider credentials. Enter or rotate keys in the admin interface.
- Enable web search for the intended roles. Provider-native search requires a selected OpenAI, Gemini, or Anthropic model. A configured standalone search engine can also be used with a local model. Web search receives a sanitized form of the user's question. Internal document excerpts can be sent to an external generation model only when its workspace policy allows that.
