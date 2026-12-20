CREATE INDEX "AiAnswerHistory_sources_lookup_idx"
    ON "AiAnswerHistory" USING GIN ("sources" jsonb_path_ops);
