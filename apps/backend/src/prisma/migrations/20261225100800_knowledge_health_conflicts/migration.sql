ALTER TABLE "AiAnswerHistory" ADD COLUMN "conflict" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "AiAnswerHistory_health_conflicts_idx"
  ON "AiAnswerHistory"("org_id", "workspace_id", "created_at" DESC) WHERE "conflict" = true;
