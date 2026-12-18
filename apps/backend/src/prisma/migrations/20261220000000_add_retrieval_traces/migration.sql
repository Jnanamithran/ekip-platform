BEGIN;

CREATE TABLE "RetrievalTrace" (
    "id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,
    "selected_role_id" TEXT NOT NULL,
    "selected_department_id" TEXT,
    "query" TEXT NOT NULL,
    "trace" JSONB NOT NULL,
    "latency_ms" DOUBLE PRECISION NOT NULL,
    "prompt_tokens" INTEGER,
    "output_tokens" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RetrievalTrace_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RetrievalTrace_latency_ms_check" CHECK ("latency_ms" >= 0),
    CONSTRAINT "RetrievalTrace_prompt_tokens_check" CHECK ("prompt_tokens" IS NULL OR "prompt_tokens" >= 0),
    CONSTRAINT "RetrievalTrace_output_tokens_check" CHECK ("output_tokens" IS NULL OR "output_tokens" >= 0)
);

CREATE INDEX "RetrievalTrace_org_id_created_at_idx" ON "RetrievalTrace"("org_id", "created_at");
CREATE INDEX "RetrievalTrace_workspace_id_department_id_created_at_idx" ON "RetrievalTrace"("workspace_id", "department_id", "created_at");
CREATE INDEX "RetrievalTrace_actor_id_created_at_idx" ON "RetrievalTrace"("actor_id", "created_at");

COMMIT;
