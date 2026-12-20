CREATE TABLE "ConnectorSource" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "owner_id" TEXT NOT NULL,
  "department_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "configuration" JSONB NOT NULL,
  "role_ids" TEXT[],
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "interval_secs" INTEGER NOT NULL DEFAULT 300,
  "next_sync_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_success" TIMESTAMP(3),
  "last_error" TEXT,
  "lease_id" TEXT,
  "lease_until" TIMESTAMP(3),
  CONSTRAINT "ConnectorSource_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ConnectorSource_enabled_next_sync_at_idx" ON "ConnectorSource"("enabled", "next_sync_at");
CREATE INDEX "ConnectorSource_org_id_workspace_id_idx" ON "ConnectorSource"("org_id", "workspace_id");

CREATE TABLE "ConnectorFile" (
  "source_id" TEXT NOT NULL,
  "external_id" TEXT NOT NULL,
  "relative_path" TEXT NOT NULL,
  "source_version" TEXT NOT NULL,
  "access" JSONB NOT NULL,
  "document_id" TEXT NOT NULL,
  CONSTRAINT "ConnectorFile_pkey" PRIMARY KEY ("source_id", "external_id"),
  CONSTRAINT "ConnectorFile_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "ConnectorSource"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ConnectorFile_document_id_key" ON "ConnectorFile"("document_id");
