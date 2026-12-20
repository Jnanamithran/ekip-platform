ALTER TABLE "AiAnswerHistory"
    ADD COLUMN "query_role_id" TEXT,
    ADD COLUMN "query_department_id" TEXT,
    ADD COLUMN "latency_ms" INTEGER;
CREATE INDEX "AiAnswerHistory_org_id_workspace_id_created_at_idx"
    ON "AiAnswerHistory" ("org_id", "workspace_id", "created_at");
