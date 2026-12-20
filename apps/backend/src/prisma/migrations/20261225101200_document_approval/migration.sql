CREATE TABLE "DocumentDraft" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "department_id" TEXT NOT NULL,
  "uploaded_by" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "folder_path" TEXT,
  "role_ids" TEXT[],
  "storage_key" TEXT,
  "content_sha256" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'Draft',
  "base_document_id" TEXT,
  "base_index_version" TEXT,
  "base_access_version" INTEGER,
  "approved_document_id" TEXT,
  "decided_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DocumentDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentDraft_org_id_workspace_id_state_created_at_idx"
  ON "DocumentDraft"("org_id", "workspace_id", "state", "created_at");
CREATE INDEX "DocumentDraft_uploaded_by_workspace_id_created_at_idx"
  ON "DocumentDraft"("uploaded_by", "workspace_id", "created_at");
