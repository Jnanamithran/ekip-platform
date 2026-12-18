CREATE TABLE "AiEvaluationFeedback" (
    "id" TEXT NOT NULL,
    "answer_history_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "correction" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "fixture_question" TEXT,
    "expected_answer" TEXT,
    "expected_behavior" TEXT,
    "category" TEXT,
    "gold" JSONB,
    "evidence" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiEvaluationFeedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiEvaluationFeedback_answer_history_id_key" UNIQUE ("answer_history_id"),
    CONSTRAINT "AiEvaluationFeedback_answer_history_id_fkey" FOREIGN KEY ("answer_history_id") REFERENCES "AiAnswerHistory"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AiEvaluationFeedback_org_id_workspace_id_status_created_at_idx"
ON "AiEvaluationFeedback"("org_id", "workspace_id", "status", "created_at");
