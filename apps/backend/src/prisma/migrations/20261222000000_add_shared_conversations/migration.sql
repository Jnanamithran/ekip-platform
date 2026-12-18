CREATE TABLE "AiConversationShare" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "viewer_user_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiConversationShare_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiConversationShare_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AiConversationShare_conversation_id_viewer_user_id_key"
ON "AiConversationShare"("conversation_id", "viewer_user_id");

CREATE INDEX "AiConversationShare_viewer_user_id_workspace_id_created_at_idx"
ON "AiConversationShare"("viewer_user_id", "workspace_id", "created_at");
