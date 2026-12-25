-- Separate Team Assistant conversations from general and project chats.
ALTER TABLE "AiConversation"
ADD COLUMN "assistant_id" TEXT;

ALTER TABLE "AiConversation"
ADD CONSTRAINT "AiConversation_assistant_id_fkey"
FOREIGN KEY ("assistant_id") REFERENCES "TeamAssistant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "AiConversation_user_id_assistant_id_updated_at_idx"
ON "AiConversation"("user_id", "assistant_id", "updated_at");
