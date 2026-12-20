ALTER TABLE "IntegrationToken"
  ADD COLUMN "connection_revision" TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "drive_permission_id" TEXT,
  ADD COLUMN "drive_org_id" TEXT,
  ADD COLUMN "drive_workspace_id" TEXT;

ALTER TABLE "Document"
  ADD COLUMN "source_acl_source_id" TEXT,
  ADD COLUMN "source_acl_identities" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "source_acl_expires_at" TIMESTAMP(3);

UPDATE "Document" AS doc SET "source_acl_source_id" = file."source_id",
    "source_acl_expires_at" = NULL, "access_version" = doc."access_version" + 1
FROM "ConnectorFile" AS file JOIN "ConnectorSource" AS source ON source."id" = file."source_id"
WHERE doc."id" = file."document_id" AND source."kind" = 'drive';
