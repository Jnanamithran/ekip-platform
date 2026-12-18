ALTER TABLE "AiConversation"
ADD COLUMN "parent_conversation_id" TEXT,
ADD COLUMN "branched_from_turn_id" TEXT;

ALTER TABLE "AiConversation"
ADD CONSTRAINT "AiConversation_parent_conversation_id_fkey"
FOREIGN KEY ("parent_conversation_id") REFERENCES "AiConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "AiConversation_parent_conversation_id_idx"
ON "AiConversation"("parent_conversation_id");
