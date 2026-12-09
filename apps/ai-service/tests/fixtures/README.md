# SQL test fixture

Load the synthetic fixture into a test PostgreSQL database from the repository root.

```sh
psql "$EKIP_SQL_TEST_DSN" -v ON_ERROR_STOP=1 -f apps/ai-service/tests/fixtures/nl_to_sql.sql
```

The expected tenant is organization **org-sample** and workspace **workspace-sample**.
The extra rows exercise tenant filtering.

From apps/ai-service, run the scorer with the fixture DSN in the environment.

    python -m scripts.score_nl_to_sql

Add --mock-model to verify the fixture and execution pipeline with the reference SQL instead of Ollama.
