ALTER TABLE "Document"
  ADD COLUMN "verified_at" TIMESTAMP(3),
  ADD COLUMN "review_by" TIMESTAMP(3),
  ADD COLUMN "verified_by" TEXT,
  ADD COLUMN "verified_version" INTEGER;

ALTER TABLE "AiAnswerHistory"
  ADD COLUMN "verified_at" TIMESTAMP(3),
  ADD COLUMN "review_by" TIMESTAMP(3),
  ADD COLUMN "verified_by" TEXT;
