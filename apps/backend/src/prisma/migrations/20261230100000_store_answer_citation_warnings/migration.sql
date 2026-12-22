ALTER TABLE "AiAnswerHistory"
    ADD COLUMN "unsupported_sentences" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
