CREATE TABLE "KnowledgeSubscription" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_through" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "KnowledgeSubscription_user_id_fkey" FOREIGN KEY ("user_id")
      REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "KnowledgeSubscription_scope_target_key"
    ON "KnowledgeSubscription"("user_id", "org_id", "workspace_id", "kind", "target");
CREATE INDEX "DocumentVersion_published_at_idx" ON "DocumentVersion"("published_at");
