ALTER TABLE "Workspace" ADD COLUMN "chat_model" TEXT;
ALTER TABLE "AiAnswerHistory"
  ADD COLUMN "model_config_key" TEXT,
  ADD COLUMN "model_latency_ms" INTEGER;
CREATE INDEX "AiAnswerHistory_model_latency_idx"
  ON "AiAnswerHistory"("org_id", "workspace_id", "created_at")
  WHERE "model_config_key" IS NOT NULL;
CREATE TABLE "ModelEvaluation" (
  "workspace_id" TEXT NOT NULL,
  "config_key" TEXT NOT NULL,
  "fixture_sha" TEXT NOT NULL,
  "scores" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ModelEvaluation_pkey" PRIMARY KEY ("workspace_id", "config_key", "fixture_sha"),
  CONSTRAINT "ModelEvaluation_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
