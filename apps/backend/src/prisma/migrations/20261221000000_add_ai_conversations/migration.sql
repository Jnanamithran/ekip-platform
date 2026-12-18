CREATE TABLE "AiConversation" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "org_id" TEXT,
    "workspace_id" TEXT,
    "title" TEXT NOT NULL DEFAULT 'New conversation',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiConversation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AiConversation_user_id_updated_at_idx"
ON "AiConversation"("user_id", "updated_at");

ALTER TABLE "AiAnswerHistory" ADD COLUMN "conversation_id" TEXT;

INSERT INTO "AiConversation" ("id", "user_id", "org_id", "workspace_id", "title", "created_at", "updated_at")
SELECT gen_random_uuid()::text, "user_id", "org_id", "workspace_id", 'Imported history', min("created_at"), max("created_at")
FROM "AiAnswerHistory"
GROUP BY "user_id", "org_id", "workspace_id";

UPDATE "AiAnswerHistory" AS answer
SET "conversation_id" = conversation."id"
FROM "AiConversation" AS conversation
WHERE answer."user_id" = conversation."user_id"
  AND answer."org_id" IS NOT DISTINCT FROM conversation."org_id"
  AND answer."workspace_id" IS NOT DISTINCT FROM conversation."workspace_id";

ALTER TABLE "AiAnswerHistory" ALTER COLUMN "conversation_id" SET NOT NULL;
ALTER TABLE "AiAnswerHistory"
ADD CONSTRAINT "AiAnswerHistory_conversation_id_fkey"
FOREIGN KEY ("conversation_id") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "AiAnswerHistory_conversation_id_created_at_idx"
ON "AiAnswerHistory"("conversation_id", "created_at");
