ALTER TABLE "AiAnswerHistory" ADD COLUMN "rating" TEXT;

ALTER TABLE "AiAnswerHistory"
ADD CONSTRAINT "AiAnswerHistory_rating_check"
CHECK ("rating" IS NULL OR "rating" IN ('up', 'down'));
