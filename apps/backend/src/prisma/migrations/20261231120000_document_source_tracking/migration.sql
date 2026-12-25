-- Persist document origin metadata so deleting a connector does not lose source history.
ALTER TABLE "Document"
ADD COLUMN "source_kind" TEXT,
ADD COLUMN "source_connector_id" TEXT,
ADD COLUMN "source_name" TEXT;

CREATE INDEX "Document_source_kind_idx" ON "Document"("source_kind");
CREATE INDEX "Document_source_connector_id_idx" ON "Document"("source_connector_id");

-- Conservative backfill from active ConnectorFile -> ConnectorSource links only.
UPDATE "Document" d
SET
  "source_kind" = cs."kind",
  "source_connector_id" = cs."id",
  "source_name" = cs."name"
FROM "ConnectorFile" cf
JOIN "ConnectorSource" cs ON cs."id" = cf."source_id"
WHERE cf."document_id" = d."id"
  AND d."source_kind" IS NULL;

-- Remaining documents with a Drive ACL mirror pointer came from Google Drive.
UPDATE "Document"
SET
  "source_kind" = 'drive',
  "source_connector_id" = COALESCE("source_connector_id", "source_acl_source_id")
WHERE "source_acl_source_id" IS NOT NULL
  AND "source_kind" IS NULL;
