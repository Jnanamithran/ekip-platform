CREATE TABLE "DocumentAccessRequest" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "requester_id" TEXT NOT NULL,
  "history_id" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "document_id" TEXT,
  "classified" BOOLEAN NOT NULL DEFAULT false,
  "state" TEXT NOT NULL DEFAULT 'Pending',
  "decided_by" TEXT,
  "decided_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DocumentAccessRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentAccessRequest_document_id_fkey" FOREIGN KEY ("document_id")
    REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentAccessRequest_requester_id_history_id_key"
  ON "DocumentAccessRequest"("requester_id", "history_id");
CREATE INDEX "DocumentAccessRequest_org_id_workspace_id_state_created_at_idx"
  ON "DocumentAccessRequest"("org_id", "workspace_id", "state", "created_at");
CREATE INDEX "DocumentAccessRequest_document_id_requester_id_state_idx"
  ON "DocumentAccessRequest"("document_id", "requester_id", "state");
