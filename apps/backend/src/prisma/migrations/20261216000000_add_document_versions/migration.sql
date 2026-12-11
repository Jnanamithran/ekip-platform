ALTER TABLE "Document" ADD COLUMN "version_number" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "DocumentVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "document_id" TEXT NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "number" INTEGER NOT NULL,
    "content_sha256" TEXT,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersedes_id" TEXT REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentVersion_document_id_number_key" ON "DocumentVersion"("document_id", "number");
CREATE INDEX "DocumentVersion_supersedes_id_idx" ON "DocumentVersion"("supersedes_id");

INSERT INTO "DocumentVersion" ("id", "document_id", "number", "content_sha256", "published_at")
SELECT doc."id", doc."id", 1, doc."content_sha256", doc."created_at"
FROM "Document" doc
LEFT JOIN "DocumentIngestJob" job ON job."document_id" = doc."id"
WHERE doc."status" = 'Indexed' OR doc."index_version" IS NOT NULL OR job."previous_status" = 'Indexed';
