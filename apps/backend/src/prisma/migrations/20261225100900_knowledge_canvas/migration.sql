CREATE TABLE "KnowledgePage" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,
    "role_ids" TEXT[] NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "published_revision" INTEGER,
    "document_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KnowledgePage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "KnowledgePage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgePage_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "Document"("id")
      ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "KnowledgePage_document_id_key" ON "KnowledgePage"("document_id");
CREATE INDEX "KnowledgePage_user_id_workspace_id_id_idx" ON "KnowledgePage"("user_id", "workspace_id", "id");
